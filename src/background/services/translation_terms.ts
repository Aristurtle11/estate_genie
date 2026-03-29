import type { TranslationBlock } from './translation_blocks';

export interface TranslationGlossaryEntry {
  source: string;
  target: string;
  annotatedTarget?: string;
  annotateFirstBodyOccurrence?: boolean;
}

export interface TranslationTermsConfig {
  glossary?: TranslationGlossaryEntry[];
  doNotTranslate?: string[];
}

export interface PreparedTermReplacement {
  entityKey: string;
  source: string;
  plain: string;
  annotated?: string;
  annotateAfterRestore: boolean;
}

export interface PreparedTranslationTerms {
  blocks: TranslationBlock[];
  replacements: Map<string, PreparedTermReplacement>;
  hasProtectedTerms: boolean;
}

export interface RestoreTranslationTermsResult {
  ok: boolean;
  text?: string;
  errors: string[];
}

type CompiledTerm =
  | {
    kind: 'glossary';
    entityKey: string;
    source: string;
    target: string;
    annotatedTarget?: string;
    annotateFirstBodyOccurrence: boolean;
  }
  | {
    kind: 'dnt';
    entityKey: string;
    source: string;
  };

const PLACEHOLDER_PREFIX = 'EG_TERM_';
const PLACEHOLDER_RE = /\[\[\[EG_TERM_\d{4}\]\]\]/g;

export const TERM_PLACEHOLDER_INSTRUCTIONS = [
  '如果 block 内出现形如 `[[[EG_TERM_0001]]]` 的术语占位符，必须原样保留。',
  '不要翻译、删除、改写、拆分或移动这些术语占位符。',
].join('\n');

export function prepareTranslationTerms(
  sourceBlocks: TranslationBlock[],
  config: TranslationTermsConfig
): PreparedTranslationTerms {
  const compiledTerms = compileTerms(config);
  if (!compiledTerms.length) {
    return {
      blocks: sourceBlocks,
      replacements: new Map(),
      hasProtectedTerms: false,
    };
  }

  const replacements = new Map<string, PreparedTermReplacement>();
  const annotatedInBody = new Set<string>();
  let nextId = 1;

  const blocks = sourceBlocks.map((block) => {
    if (block.kind === 'image') return block;

    const text = replaceTermsInText(block.text, block.kind, compiledTerms, annotatedInBody, replacements, () => {
      const id = String(nextId++).padStart(4, '0');
      return `[[[${PLACEHOLDER_PREFIX}${id}]]]`;
    });

    if (text === block.text) return block;
    return { ...block, text };
  });

  return {
    blocks,
    replacements,
    hasProtectedTerms: replacements.size > 0,
  };
}

export function restoreTranslationTerms(
  text: string,
  replacements: Map<string, PreparedTermReplacement>
): RestoreTranslationTermsResult {
  if (!replacements.size) {
    return { ok: true, text, errors: [] };
  }

  let restored = text;
  const errors: string[] = [];
  const consumedReplacements: Array<{ marker: string; replacement: string; meta: PreparedTermReplacement }> = [];
  let consumedIndex = 1;

  for (const [placeholder, replacement] of replacements.entries()) {
    const count = countOccurrences(restored, placeholder);
    if (count === 1) {
      const marker = `[[[EG_RESTORED_${String(consumedIndex++).padStart(4, '0')}]]]`;
      restored = restored.replace(placeholder, marker);
      consumedReplacements.push({ marker, replacement: replacement.plain, meta: replacement });
      continue;
    }

    if (count === 0) {
      const marker = `[[[EG_RESTORED_${String(consumedIndex++).padStart(4, '0')}]]]`;
      const consumed = consumeFirstReplacement(restored, replacement, marker);
      if (consumed) {
        restored = consumed.text;
        consumedReplacements.push({ marker, replacement: consumed.replacement, meta: replacement });
        continue;
      }
      errors.push(`missing_term_placeholder_${placeholder}`);
      continue;
    }

    errors.push(`duplicate_term_placeholder_${placeholder}`);
  }

  consumedReplacements.forEach(({ marker, replacement, meta }) => {
    const finalReplacement =
      meta.annotateAfterRestore && meta.annotated && replacement === meta.plain
        ? meta.annotated
        : replacement;
    restored = restored.replace(marker, finalReplacement);
  });

  restored = collapseRedundantAdjacentAnnotations(
    restored,
    consumedReplacements.map(({ meta }) => meta)
  );

  const leftovers = restored.match(PLACEHOLDER_RE) ?? [];
  leftovers.forEach((placeholder) => {
    errors.push(`unresolved_term_placeholder_${placeholder}`);
  });

  if (errors.length) {
    return { ok: false, errors: Array.from(new Set(errors)) };
  }

  return { ok: true, text: restored, errors: [] };
}

function compileTerms(config: TranslationTermsConfig): CompiledTerm[] {
  const glossary = (config.glossary ?? [])
    .filter((entry) => entry.source?.trim() && entry.target?.trim())
    .map((entry) => ({
      kind: 'glossary' as const,
      entityKey: entry.annotatedTarget?.trim() || entry.target.trim(),
      source: entry.source.trim(),
      target: entry.target.trim(),
      annotatedTarget: entry.annotatedTarget?.trim(),
      annotateFirstBodyOccurrence: Boolean(entry.annotateFirstBodyOccurrence),
    }));

  const dnt = (config.doNotTranslate ?? [])
    .filter((entry) => entry?.trim())
    .map((entry) => ({
      kind: 'dnt' as const,
      entityKey: entry.trim(),
      source: entry.trim(),
    }));

  return [...glossary, ...dnt].sort((a, b) => b.source.length - a.source.length);
}

function replaceTermsInText(
  text: string,
  blockKind: TranslationBlock['kind'],
  terms: CompiledTerm[],
  annotatedInBody: Set<string>,
  replacements: Map<string, PreparedTermReplacement>,
  nextPlaceholder: () => string
): string {
  let cursor = 0;
  let out = '';

  while (cursor < text.length) {
    const composite = findCompositeEntityTermAt(text, cursor, terms);
    if (composite) {
      const placeholder = nextPlaceholder();
      replacements.set(placeholder, resolveReplacement(composite.primaryTerm, blockKind, annotatedInBody));
      out += placeholder;
      cursor += composite.length;
      continue;
    }

    const match = findTermAt(text, cursor, terms);
    if (!match) {
      out += text[cursor];
      cursor += 1;
      continue;
    }

    const placeholder = nextPlaceholder();
    replacements.set(placeholder, resolveReplacement(match, blockKind, annotatedInBody));
    out += placeholder;
    cursor += match.source.length;
  }

  return out;
}

function findTermAt(text: string, index: number, terms: CompiledTerm[]): CompiledTerm | null {
  for (const term of terms) {
    if (!text.startsWith(term.source, index)) continue;
    if (!matchesBoundaries(text, index, term.source)) continue;
    return term;
  }
  return null;
}

function findCompositeEntityTermAt(
  text: string,
  index: number,
  terms: CompiledTerm[]
): { primaryTerm: CompiledTerm; length: number } | null {
  const first = findTermAt(text, index, terms);
  if (!first || first.kind !== 'glossary') return null;

  let cursor = index + first.source.length;
  cursor = consumeInlineWhitespace(text, cursor);

  const open = text[cursor];
  if (open !== '(' && open !== '（') return null;
  cursor += 1;
  cursor = consumeInlineWhitespace(text, cursor);

  const second = findTermAt(text, cursor, terms);
  if (!second || second.kind !== 'glossary' || second.entityKey !== first.entityKey) {
    return null;
  }
  cursor += second.source.length;
  cursor = consumeInlineWhitespace(text, cursor);

  const close = text[cursor];
  if (close !== ')' && close !== '）') return null;

  return {
    primaryTerm: first,
    length: cursor + 1 - index,
  };
}

function consumeInlineWhitespace(text: string, index: number): number {
  let cursor = index;
  while (cursor < text.length && /\s/.test(text[cursor] ?? '')) {
    cursor += 1;
  }
  return cursor;
}

function matchesBoundaries(text: string, index: number, source: string): boolean {
  const end = index + source.length;
  const startsWithWord = isAsciiWordChar(source[0] ?? '');
  const endsWithWord = isAsciiWordChar(source[source.length - 1] ?? '');
  const before = index > 0 ? text[index - 1] : '';
  const after = end < text.length ? text[end] : '';

  if (startsWithWord && isAsciiWordChar(before)) return false;
  if (endsWithWord && isAsciiWordChar(after)) return false;
  return true;
}

function resolveReplacement(
  term: CompiledTerm,
  blockKind: TranslationBlock['kind'],
  annotatedInBody: Set<string>
): PreparedTermReplacement {
  if (term.kind === 'dnt') {
    return {
      source: term.source,
      plain: term.source,
      entityKey: term.entityKey,
      annotateAfterRestore: false,
    };
  }

  if (
    blockKind === 'paragraph' &&
    term.annotateFirstBodyOccurrence &&
    term.annotatedTarget &&
    !annotatedInBody.has(term.entityKey)
  ) {
    annotatedInBody.add(term.entityKey);
    return {
      entityKey: term.entityKey,
      source: term.source,
      plain: term.target,
      annotated: term.annotatedTarget,
      annotateAfterRestore: true,
    };
  }

  return {
    entityKey: term.entityKey,
    source: term.source,
    plain: term.target,
    annotated: term.annotatedTarget,
    annotateAfterRestore: false,
  };
}

function isAsciiWordChar(char: string): boolean {
  return /[A-Za-z0-9]/.test(char);
}

function countOccurrences(text: string, token: string): number {
  return text.split(token).length - 1;
}

function replaceFirst(text: string, token: string, replacement: string): string {
  const index = text.indexOf(token);
  if (index < 0) return text;
  return `${text.slice(0, index)}${replacement}${text.slice(index + token.length)}`;
}

function replaceRange(text: string, start: number, end: number, replacement: string): string {
  return `${text.slice(0, start)}${replacement}${text.slice(end)}`;
}

function consumeFirstReplacement(
  text: string,
  replacement: PreparedTermReplacement,
  marker: string
): { text: string; replacement: string } | null {
  if (replacement.annotated) {
    const expandedAnnotated = consumeExpandedAnnotatedReplacement(text, replacement, marker);
    if (expandedAnnotated) {
      return expandedAnnotated;
    }
  }

  if (replacement.annotated) {
    const annotatedPattern = buildFlexibleTokenPattern(replacement.annotated);
    const annotatedMatch = annotatedPattern.exec(text);
    if (annotatedMatch?.index != null) {
      return {
        text: replaceRange(text, annotatedMatch.index, annotatedMatch.index + annotatedMatch[0].length, marker),
        replacement: replacement.annotated,
      };
    }
  }

  const exactCandidates = [
    { token: replacement.plain, replacement: replacement.plain },
    { token: replacement.source, replacement: replacement.plain },
  ].filter((candidate, index, candidates) => {
    return candidates.findIndex((item) => item.token === candidate.token) === index;
  });

  for (const candidate of exactCandidates) {
    if (!text.includes(candidate.token)) continue;
    return {
      text: replaceFirst(text, candidate.token, marker),
      replacement: candidate.replacement,
    };
  }
  return null;
}

function consumeExpandedAnnotatedReplacement(
  text: string,
  replacement: PreparedTermReplacement,
  marker: string
): { text: string; replacement: string } | null {
  if (!replacement.annotated) return null;

  const pattern = new RegExp(`${escapeRegExp(replacement.plain)}\\s*[（(]([^）)]*)[）)]`);
  const match = pattern.exec(text);
  if (!match || match.index == null) return null;

  const inner = normalizeLooseToken(match[1] ?? '');
  if (!inner) return null;

  const annotationLabel = extractAnnotationLabel(replacement.annotated);
  const candidates = [replacement.plain, replacement.source, annotationLabel]
    .filter(Boolean)
    .map((candidate) => normalizeLooseToken(candidate));

  if (!candidates.some((candidate) => candidate && inner.includes(candidate))) {
    return null;
  }

  return {
    text: replaceRange(text, match.index, match.index + match[0].length, marker),
    replacement: replacement.annotated,
  };
}

function collapseRedundantAdjacentAnnotations(
  text: string,
  replacements: PreparedTermReplacement[]
): string {
  const metas = Array.from(
    new Map(
      replacements.map((replacement) => [
        `${replacement.entityKey}\u0000${replacement.plain}\u0000${replacement.annotated ?? ''}`,
        replacement,
      ])
    ).values()
  );

  let normalized = text;
  metas.forEach((replacement) => {
    if (replacement.annotated) {
      const annotatedDuplicateCandidates = Array.from(
        new Set([replacement.plain, replacement.source, replacement.annotated].filter(Boolean) as string[])
      );
      normalized = collapseTrailingParentheticalDuplicate(
        normalized,
        replacement.annotated,
        annotatedDuplicateCandidates
      );
    }
    normalized = collapseTrailingParentheticalDuplicate(normalized, replacement.plain, [replacement.plain]);
  });
  return normalized;
}

function collapseTrailingParentheticalDuplicate(
  text: string,
  anchor: string,
  duplicateCandidates: string[]
): string {
  if (!anchor || !duplicateCandidates.length) return text;

  const duplicatePattern = duplicateCandidates
    .map((candidate) => buildFlexibleTokenPattern(candidate).source)
    .join('|');

  if (!duplicatePattern) return text;

  const pattern = new RegExp(
    `(${escapeRegExp(anchor)})\\s*[（(]\\s*(?:${duplicatePattern})\\s*[）)]`,
    'g'
  );
  return text.replace(pattern, '$1');
}

function extractAnnotationLabel(annotated: string): string {
  const match = annotated.match(/[（(]\s*([^()（）]+?)\s*[）)]\s*$/);
  return match?.[1]?.trim() ?? '';
}

function normalizeLooseToken(token: string): string {
  return token
    .replace(/[（(]/g, '(')
    .replace(/[）)]/g, ')')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function buildFlexibleTokenPattern(token: string): RegExp {
  let pattern = '';

  for (const char of token) {
    if (char === '（' || char === '(') {
      pattern += '\\s*[（(]\\s*';
      continue;
    }

    if (char === '）' || char === ')') {
      pattern += '\\s*[）)]';
      continue;
    }

    if (/\s/.test(char)) {
      pattern += '\\s*';
      continue;
    }

    pattern += escapeRegExp(char);
  }

  return new RegExp(pattern);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
