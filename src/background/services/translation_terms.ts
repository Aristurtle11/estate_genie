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

export interface PreparedTranslationTerms {
  blocks: TranslationBlock[];
  replacements: Map<string, string>;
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
    source: string;
    target: string;
    annotatedTarget?: string;
    annotateFirstBodyOccurrence: boolean;
  }
  | {
    kind: 'dnt';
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

  const replacements = new Map<string, string>();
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
  replacements: Map<string, string>
): RestoreTranslationTermsResult {
  if (!replacements.size) {
    return { ok: true, text, errors: [] };
  }

  let restored = text;
  const errors: string[] = [];
  const consumedReplacements: Array<{ marker: string; replacement: string }> = [];
  let consumedIndex = 1;

  for (const [placeholder, replacement] of replacements.entries()) {
    const count = countOccurrences(restored, placeholder);
    if (count === 1) {
      restored = restored.replace(placeholder, replacement);
      continue;
    }

    if (count === 0) {
      const replacementCount = countOccurrences(restored, replacement);
      if (replacementCount >= 1) {
        const marker = `[[[EG_RESTORED_${String(consumedIndex++).padStart(4, '0')}]]]`;
        restored = replaceFirst(restored, replacement, marker);
        consumedReplacements.push({ marker, replacement });
        continue;
      }
      errors.push(`missing_term_placeholder_${placeholder}`);
      continue;
    }

    errors.push(`duplicate_term_placeholder_${placeholder}`);
  }

  consumedReplacements.forEach(({ marker, replacement }) => {
    restored = restored.replace(marker, replacement);
  });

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
      source: entry.source.trim(),
      target: entry.target.trim(),
      annotatedTarget: entry.annotatedTarget?.trim(),
      annotateFirstBodyOccurrence: Boolean(entry.annotateFirstBodyOccurrence),
    }));

  const dnt = (config.doNotTranslate ?? [])
    .filter((entry) => entry?.trim())
    .map((entry) => ({
      kind: 'dnt' as const,
      source: entry.trim(),
    }));

  return [...glossary, ...dnt].sort((a, b) => b.source.length - a.source.length);
}

function replaceTermsInText(
  text: string,
  blockKind: TranslationBlock['kind'],
  terms: CompiledTerm[],
  annotatedInBody: Set<string>,
  replacements: Map<string, string>,
  nextPlaceholder: () => string
): string {
  let cursor = 0;
  let out = '';

  while (cursor < text.length) {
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
): string {
  if (term.kind === 'dnt') return term.source;

  if (
    blockKind === 'paragraph' &&
    term.annotateFirstBodyOccurrence &&
    term.annotatedTarget &&
    !annotatedInBody.has(term.source)
  ) {
    annotatedInBody.add(term.source);
    return term.annotatedTarget;
  }

  return term.target;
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
