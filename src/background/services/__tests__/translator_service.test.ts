import { describe, expect, it, vi } from 'vitest';

import { __resetTranslatorAssetCacheForTests, TranslatorService } from '../translator_service';

import type { AppSettings, ChatHistory } from '@/types/models';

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

describe('TranslatorService', () => {
  it('throws when api key missing', async () => {
    const client = {
      generateContent: vi.fn(),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings({ geminiApiKey: undefined }));
    await expect(svc.translateArticle({ markdownContent: 'hi' })).rejects.toThrow('gemini_api_key_missing');
  });

  it('translates article successfully', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: '<<<EG_BLOCK:0001:PARAGRAPH>>>\n翻译结果\n<<<END_EG_BLOCK:0001>>>',
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });
    const res = await svc.translateArticle({ markdownContent: 'hello', config: { temperature: 0.5 } });
    expect(res.text).toBe('翻译结果');
    expect(res.conversation[0]?.parts[0]?.text).toContain('<<<EG_BLOCK:0001:PARAGRAPH>>>');
    expect(res.conversation[1]?.parts[0]?.text).toBe('翻译结果');
    expect(client.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-2.5-pro',
        contents: expect.any(Array),
        config: expect.objectContaining({ temperature: 0.5 }),
      })
    );
  });

  it('rebuilds translated markdown using source block order', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0003:HEADING:2>>>',
          '第二节',
          '<<<END_EG_BLOCK:0003>>>',
          '',
          '<<<EG_BLOCK:0004:PARAGRAPH>>>',
          '正文二',
          '<<<END_EG_BLOCK:0004>>>',
          '',
          '<<<EG_BLOCK:0001:HEADING:2>>>',
          '第一节',
          '<<<END_EG_BLOCK:0001>>>',
          '',
          '<<<EG_BLOCK:0002:PARAGRAPH>>>',
          '正文一',
          '<<<END_EG_BLOCK:0002>>>',
        ].join('\n'),
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });

    const res = await svc.translateArticle({
      markdownContent: '## First\n\nBody 1\n\n## Second\n\nBody 2',
    });

    expect(res.text).toBe('## 第一节\n\n正文一\n\n## 第二节\n\n正文二');
  });

  it('repairs invalid block output once before failing', async () => {
    const client = {
      generateContent: vi
        .fn()
        .mockResolvedValueOnce({ text: '坏掉的输出' })
        .mockResolvedValueOnce({
          text: '<<<EG_BLOCK:0001:PARAGRAPH>>>\n修复后的译文\n<<<END_EG_BLOCK:0001>>>',
        }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });

    const res = await svc.translateArticle({ markdownContent: 'hello' });

    expect(res.text).toBe('修复后的译文');
    expect(client.generateContent).toHaveBeenCalledTimes(2);
  });

  it('raises error on empty text with finishReason', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({ text: '', finishReason: 'blocked' }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });
    await expect(svc.translateArticle({ markdownContent: 'hello' })).rejects.toThrow('blocked');
  });

  it('restores glossary and do-not-translate placeholders after translation', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          '[[[EG_TERM_0001]]] 表示，[[[EG_TERM_0002]]] 仍然看好市场。',
          '<<<END_EG_BLOCK:0001>>>',
        ].join('\n'),
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({
      'asset/translate_prompts.txt': 'PROMPT',
      'asset/translation_terms.json': JSON.stringify({
        glossary: [
          {
            source: 'Jerome Powell',
            target: '杰罗姆·鲍威尔',
            annotatedTarget: '杰罗姆·鲍威尔（Jerome Powell）',
            annotateFirstBodyOccurrence: true,
          },
        ],
        doNotTranslate: ['Brett Walsdorf'],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Jerome Powell said Brett Walsdorf remains optimistic.',
    });

    expect(res.text).toBe('杰罗姆·鲍威尔（Jerome Powell） 表示，Brett Walsdorf 仍然看好市场。');
    expect(res.conversation[0]?.parts[0]?.text).toContain('[[[EG_TERM_0001]]]');
    expect(res.conversation[0]?.parts[0]?.text).toContain('[[[EG_TERM_0002]]]');
  });

  it('uses plain glossary form in heading and annotated form on first body occurrence', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:HEADING:2>>>',
          '[[[EG_TERM_0001]]] 称住房负担能力仍是一项挑战',
          '<<<END_EG_BLOCK:0001>>>',
          '',
          '<<<EG_BLOCK:0002:PARAGRAPH>>>',
          '[[[EG_TERM_0002]]] 表示，购房者对按揭利率仍然十分敏感。',
          '<<<END_EG_BLOCK:0002>>>',
        ].join('\n'),
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({
      'asset/translate_prompts.txt': 'PROMPT',
      'asset/translation_terms.json': JSON.stringify({
        glossary: [
          {
            source: 'Jerome Powell',
            target: '杰罗姆·鲍威尔',
            annotatedTarget: '杰罗姆·鲍威尔（Jerome Powell）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: '## Jerome Powell says affordability remains a challenge\n\nJerome Powell said buyers remain sensitive to mortgage rates.',
    });

    expect(res.text).toBe(
      '## 杰罗姆·鲍威尔 称住房负担能力仍是一项挑战\n\n杰罗姆·鲍威尔（Jerome Powell） 表示，购房者对按揭利率仍然十分敏感。'
    );
  });

  it('repairs output when a protected placeholder is dropped', async () => {
    const client = {
      generateContent: vi
        .fn()
        .mockResolvedValueOnce({
          text: [
            '<<<EG_BLOCK:0001:PARAGRAPH>>>',
            '译文里把名字丢了。',
            '<<<END_EG_BLOCK:0001>>>',
          ].join('\n'),
        })
        .mockResolvedValueOnce({
          text: [
            '<<<EG_BLOCK:0001:PARAGRAPH>>>',
            '[[[EG_TERM_0001]]] 表示市场仍然紧张。',
            '<<<END_EG_BLOCK:0001>>>',
          ].join('\n'),
        }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({
      'asset/translate_prompts.txt': 'PROMPT',
      'asset/translation_terms.json': JSON.stringify({
        doNotTranslate: ['Brett Walsdorf'],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Brett Walsdorf said inventory remains tight.',
    });

    expect(res.text).toBe('Brett Walsdorf 表示市场仍然紧张。');
    expect(client.generateContent).toHaveBeenCalledTimes(2);
  });

  it('accepts already-restored protected terms when model outputs final text directly', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          'Brett Walsdorf 表示市场仍然紧张，Brett Walsdorf 认为库存不会很快改善。',
          '<<<END_EG_BLOCK:0001>>>',
        ].join('\n'),
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({
      'asset/translate_prompts.txt': 'PROMPT',
      'asset/translation_terms.json': JSON.stringify({
        doNotTranslate: ['Brett Walsdorf'],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Brett Walsdorf said inventory remains tight. Brett Walsdorf expects improvement to be slow.',
    });

    expect(res.text).toBe('Brett Walsdorf 表示市场仍然紧张，Brett Walsdorf 认为库存不会很快改善。');
    expect(client.generateContent).toHaveBeenCalledTimes(1);
  });

  it('removes 对 Realtor.com 表示 for simple tells/told/said to Realtor.com patterns', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          '“我看到佛罗里达州的 Tampa、Jacksonville 和 Orlando 等市场出现了更多降价情况，”Ron Myers 对 Realtor.com 表示。',
          '<<<END_EG_BLOCK:0001>>>',
        ].join('\n'),
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });

    const res = await svc.translateArticle({
      markdownContent:
        '"I am seeing more price cuts in Florida markets like Tampa, Jacksonville, and Orlando," Ron Myers tells Realtor.com.',
    });

    expect(res.text).toBe(
      '“我看到佛罗里达州的 Tampa、Jacksonville 和 Orlando 等市场出现了更多降价情况，”Ron Myers 表示。'
    );
  });

  it('normalizes interview-style Realtor.com attribution to 在接受 Realtor.com 采访时表示', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          'Ron Myers 对 Realtor.com 表示，市场仍然相当疲软。',
          '<<<END_EG_BLOCK:0001>>>',
        ].join('\n'),
      }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });

    const res = await svc.translateArticle({
      markdownContent: 'Speaking to Realtor.com, Ron Myers said the market remains fairly soft.',
    });

    expect(res.text).toBe('Ron Myers 在接受 Realtor.com 采访时表示，市场仍然相当疲软。');
  });

  it('startTitleGeneration returns title and history', async () => {
    const history: ChatHistory[] = [{ role: 'user', parts: [{ text: 'hi' }] }];
    const sendMessage = vi.fn().mockResolvedValue({ text: '标题', history });
    const client = {
      generateContent: vi.fn(),
      createChat: vi.fn().mockReturnValue({
        sendMessage,
      }),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });
    const res = await svc.startTitleGeneration({ conversation: history });
    expect(res.title).toBe('标题');
    expect(res.history).toBe(history);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('TITLE_PROMPT') })
    );
  });

  it('regenerateTitle uses existing history and returns new history', async () => {
    const newHistory: ChatHistory[] = [{ role: 'model', parts: [{ text: 'new' }] }];
    const sendMessage = vi.fn().mockResolvedValue({ text: '新标题', history: newHistory });
    const client = {
      generateContent: vi.fn(),
      createChat: vi.fn().mockReturnValue({ sendMessage }),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/title_regenerate_prompts.txt': 'TITLE_RETRY_PROMPT' });
    const res = await svc.regenerateTitle([{ role: 'user', parts: [{ text: 'old' }] }], {
      sourceUrl: 'https://example.com',
      fallbackTitle: '原题',
    });
    expect(res.title).toBe('新标题');
    expect(res.history).toBe(newHistory);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('TITLE_RETRY_PROMPT') })
    );
  });
});
