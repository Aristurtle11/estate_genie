export type TranslationBlockKind = 'heading' | 'paragraph' | 'image';

export interface TranslationBlock {
  id: string;
  index: number;
  kind: TranslationBlockKind;
  level?: number;
  sourceMarkdown: string;
  text: string;
}

interface ParsedBlock {
  id: string;
  kind: TranslationBlockKind;
  text: string;
}

export interface RebuildResult {
  ok: boolean;
  markdown?: string;
  errors: string[];
}

const BLOCK_START_RE = /<<<EG_BLOCK:(\d{4}):(HEADING|PARAGRAPH|IMAGE)(?::(\d+))?>>>\n([\s\S]*?)\n<<<END_EG_BLOCK:\1>>>/g;

export const BLOCK_PROTOCOL_INSTRUCTIONS = [
  '以下正文使用 BLOCK 协议。',
  '必须原样保留所有 `<<<EG_BLOCK:...>>>` 与 `<<<END_EG_BLOCK:...>>>` 标记以及其中的 BLOCK ID。',
  '不得新增、删除、合并、拆分 block。',
  '只翻译 HEADING 与 PARAGRAPH block 内部文本。',
  'IMAGE block 内的占位内容必须原样保留。',
  '如果 block 内出现形如 `[[[EG_TERM_0001]]]` 的术语占位符，必须原样保留。',
  'HEADING block 内只输出标题文字，不要添加 `#` 或其他 Markdown 标记。',
  '仅输出合法的 BLOCK 结果，不要输出说明。',
].join('\n');

export const BLOCK_PROTOCOL_REPAIR_INSTRUCTIONS = [
  '你上一次返回的结果破坏了 BLOCK 协议，请重新输出合法的 BLOCK 结果。',
  '必须原样保留所有 `<<<EG_BLOCK:...>>>` 与 `<<<END_EG_BLOCK:...>>>` 标记以及其中的 BLOCK ID。',
  '不得新增、删除、合并、拆分 block。',
  '只翻译 HEADING 与 PARAGRAPH block 内部文本。',
  'IMAGE block 内的占位内容必须原样保留。',
  '如果 block 内出现形如 `[[[EG_TERM_0001]]]` 的术语占位符，必须原样保留。',
  'HEADING block 内只输出标题文字，不要添加 `#` 或其他 Markdown 标记。',
  '仅输出修正后的 BLOCK 结果，不要输出解释。',
].join('\n');

export function markdownToTranslationBlocks(markdown: string): TranslationBlock[] {
  const normalized = markdown.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const chunks = normalized
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  return chunks.map((chunk, index) => {
    const id = String(index + 1).padStart(4, '0');
    const headingMatch = /^(#{1,6})\s+([^\n]+)$/.exec(chunk);
    if (headingMatch) {
      return {
        id,
        index,
        kind: 'heading' as const,
        level: headingMatch[1].length,
        sourceMarkdown: chunk,
        text: headingMatch[2].trim(),
      };
    }

    if (/^!\[[^\]]*]\(([^)]+)\)$/.test(chunk)) {
      return {
        id,
        index,
        kind: 'image' as const,
        sourceMarkdown: chunk,
        text: `[[IMAGE_BLOCK_${id}]]`,
      };
    }

    return {
      id,
      index,
      kind: 'paragraph' as const,
      sourceMarkdown: chunk,
      text: chunk,
    };
  });
}

export function serializeTranslationBlocks(blocks: TranslationBlock[]): string {
  return blocks
    .map((block) => {
      const kind = block.kind.toUpperCase();
      const start =
        block.kind === 'heading'
          ? `<<<EG_BLOCK:${block.id}:${kind}:${block.level ?? 2}>>>`
          : `<<<EG_BLOCK:${block.id}:${kind}>>>`;
      return `${start}\n${block.text}\n<<<END_EG_BLOCK:${block.id}>>>`;
    })
    .join('\n\n');
}

export function rebuildMarkdownFromTranslatedBlocks(
  sourceBlocks: TranslationBlock[],
  translatedText: string
): RebuildResult {
  const parsed = parseTranslatedBlocks(translatedText);
  const errors = [...parsed.errors];
  const sourceById = new Map(sourceBlocks.map((block) => [block.id, block]));
  const translatedById = new Map<string, ParsedBlock>();

  parsed.blocks.forEach((block) => {
    const source = sourceById.get(block.id);
    if (!source) {
      errors.push(`unknown_block_${block.id}`);
      return;
    }
    if (source.kind !== block.kind) {
      errors.push(`kind_mismatch_${block.id}`);
      return;
    }
    if (translatedById.has(block.id)) {
      errors.push(`duplicate_block_${block.id}`);
      return;
    }
    translatedById.set(block.id, block);
  });

  sourceBlocks.forEach((block) => {
    if (block.kind === 'image') return;
    const translated = translatedById.get(block.id);
    if (!translated) {
      errors.push(`missing_block_${block.id}`);
      return;
    }
    if (!normalizeBlockText(translated.text).trim()) {
      errors.push(`empty_block_${block.id}`);
    }
  });

  if (errors.length) {
    return { ok: false, errors: Array.from(new Set(errors)) };
  }

  const markdown = sourceBlocks
    .map((block) => {
      if (block.kind === 'image') return block.sourceMarkdown;

      const translated = translatedById.get(block.id);
      if (!translated) return block.sourceMarkdown;
      const text = normalizeBlockText(translated.text, block.kind);
      if (block.kind === 'heading') {
        return `${'#'.repeat(block.level ?? 2)} ${text}`;
      }
      return text;
    })
    .join('\n\n');

  return { ok: true, markdown, errors: [] };
}

function parseTranslatedBlocks(text: string): { blocks: ParsedBlock[]; errors: string[] } {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { blocks: [], errors: ['no_blocks_found'] };
  }

  const blocks: ParsedBlock[] = [];
  const errors: string[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  BLOCK_START_RE.lastIndex = 0;
  while ((match = BLOCK_START_RE.exec(normalized)) !== null) {
    const before = normalized.slice(cursor, match.index);
    if (before.trim()) {
      errors.push('unexpected_text_outside_blocks');
    }
    cursor = match.index + match[0].length;
    const [, id, rawKind, _level, rawText] = match;
    blocks.push({
      id,
      kind: rawKind.toLowerCase() as TranslationBlockKind,
      text: rawText ?? '',
    });
  }

  const tail = normalized.slice(cursor);
  if (tail.trim()) {
    errors.push('unexpected_text_outside_blocks');
  }
  if (!blocks.length) {
    errors.push('no_blocks_found');
  }

  return { blocks, errors };
}

function normalizeBlockText(text: string, kind?: TranslationBlockKind): string {
  let normalized = text.replace(/\r\n/g, '\n').trim();
  if (kind === 'heading') {
    normalized = normalized.replace(/^\s*#{1,6}\s+/, '').trim();
  }
  return normalized.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}
