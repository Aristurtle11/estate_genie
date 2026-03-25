/* eslint-env node */
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

import { __resetTranslatorAssetCacheForTests, TranslatorService } from '../translator_service';
import { markdownToTranslationBlocks } from '../translation_blocks';
import { extract } from '../../../content/adapters/realtor.com';

import type { AppSettings, ArticleItem } from '../../../types/models';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const mockSettings = (overrides?: Partial<AppSettings>): (() => Promise<AppSettings>) => {
  return async () =>
    ({
      geminiApiKey: 'KEY',
      geminiModel: 'gemini-2.5-pro',
      ...overrides,
    } as AppSettings);
};

const mockPromptFiles = (files: Record<string, string>) => {
  __resetTranslatorAssetCacheForTests();
  const allFiles: Record<string, string> = {
    'asset/translation_terms.json': JSON.stringify({ glossary: [], doNotTranslate: [] }),
    ...files,
  };
  (globalThis as any).fetch = vi.fn().mockImplementation(async (input: string) => ({
    ok: true,
    text: () => Promise.resolve(allFiles[input] ?? ''),
  }));
  (globalThis as any).chrome = { runtime: { getURL: (p: string) => p } } as any;
};

const loadFixture = (name: string) => {
  const html = readFileSync(path.join(__dirname, '../../../content/__tests__/fixtures', name), {
    encoding: 'utf-8',
  });
  return new JSDOM(html, { url: 'https://www.realtor.com/news/' });
};

const itemsToMarkdown = (items: ArticleItem[], titleToExclude?: string) =>
  items
    .map((item) => {
      if (item.kind === 'heading') {
        if (titleToExclude && item.text.trim() === titleToExclude.trim()) return '';
        return `${'#'.repeat(item.level)} ${item.text}`;
      }
      if (item.kind === 'paragraph') return item.text;
      if (item.kind === 'image') {
        if ((item as any).isBusinessCard || (item as any).isSponsor) return '';
        return `![${item.alt ?? ''}](${item.url})`;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n\n');

const serializeOutOfOrderTranslation = (markdown: string) => {
  const blocks = markdownToTranslationBlocks(markdown);
  const grouped = [
    ...blocks.filter((block) => block.kind === 'heading'),
    ...blocks.filter((block) => block.kind === 'paragraph'),
    ...blocks.filter((block) => block.kind === 'image'),
  ];

  return grouped
    .map((block) => {
      const kind = block.kind.toUpperCase();
      const start =
        block.kind === 'heading'
          ? `<<<EG_BLOCK:${block.id}:${kind}:${block.level ?? 2}>>>`
          : `<<<EG_BLOCK:${block.id}:${kind}>>>`;
      const translatedText =
        block.kind === 'heading'
          ? `标题-${block.id}`
          : block.kind === 'paragraph'
            ? `段落-${block.id}`
            : block.text;
      return `${start}\n${translatedText}\n<<<END_EG_BLOCK:${block.id}>>>`;
    })
    .join('\n\n');
};

describe('TranslatorService fixture integration', () => {
  it('keeps headings embedded in original positions for extracted fixture article', async () => {
    const dom = loadFixture('test.html');
    const items = extract(dom.window.document, dom.window.location.href);
    const markdown = itemsToMarkdown(items);
    const sourceBlocks = markdownToTranslationBlocks(markdown);
    const sourceNonImageOrder = sourceBlocks
      .filter((block) => block.kind !== 'image')
      .map((block) => `${block.kind === 'heading' ? '标题' : '段落'}-${block.id}`);
    const groupedNonImageOrder = [
      ...sourceBlocks.filter((block) => block.kind === 'heading'),
      ...sourceBlocks.filter((block) => block.kind === 'paragraph'),
    ].map((block) => `${block.kind === 'heading' ? '标题' : '段落'}-${block.id}`);

    expect(sourceBlocks.filter((block) => block.kind === 'heading').length).toBeGreaterThan(1);
    expect(sourceNonImageOrder).not.toEqual(groupedNonImageOrder);

    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: serializeOutOfOrderTranslation(markdown),
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });

    const res = await svc.translateArticle({ markdownContent: markdown });
    const resultBlocks = markdownToTranslationBlocks(res.text);
    const resultNonImageOrder = resultBlocks
      .filter((block) => block.kind !== 'image')
      .map((block) => block.text);

    expect(resultNonImageOrder).toEqual(sourceNonImageOrder);
  });
});
