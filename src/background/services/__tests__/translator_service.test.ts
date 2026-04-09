/* eslint-env node */
/* global globalThis */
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

  it('accepts plain glossary output and deterministically annotates only the first body occurrence', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:HEADING:2>>>',
          '房利美 更新公寓规则',
          '<<<END_EG_BLOCK:0001>>>',
          '',
          '<<<EG_BLOCK:0002:PARAGRAPH>>>',
          '房利美 本周更新了其公寓规则。',
          '<<<END_EG_BLOCK:0002>>>',
          '',
          '<<<EG_BLOCK:0003:PARAGRAPH>>>',
          '房利美 随后补充了更多细节。',
          '<<<END_EG_BLOCK:0003>>>',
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
            source: 'Fannie Mae',
            target: '房利美',
            annotatedTarget: '房利美（Fannie Mae）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent:
        '## Fannie Mae updates condo rules\n\nFannie Mae updated its condo rules this week.\n\nFannie Mae later added more details.',
    });

    expect(res.text).toBe(
      '## 房利美 更新公寓规则\n\n房利美（Fannie Mae） 本周更新了其公寓规则。\n\n房利美 随后补充了更多细节。'
    );
  });

  it('accepts already annotated glossary output without double-applying annotation', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          '房利美（Fannie Mae） 本周更新了其公寓规则。',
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
            source: 'Fannie Mae',
            target: '房利美',
            annotatedTarget: '房利美（Fannie Mae）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Fannie Mae updated its condo rules this week.',
    });

    expect(res.text).toBe('房利美（Fannie Mae） 本周更新了其公寓规则。');
  });

  it('accepts annotated glossary output that uses ASCII parentheses variants', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          '房利美 (Fannie Mae) 本周更新了其公寓规则。',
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
            source: 'Fannie Mae',
            target: '房利美',
            annotatedTarget: '房利美（Fannie Mae）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Fannie Mae updated its condo rules this week.',
    });

    expect(res.text).toBe('房利美（Fannie Mae） 本周更新了其公寓规则。');
  });

  it('accepts glossary output when model leaves the source term in place', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          'Fannie Mae 本周更新了其公寓规则。',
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
            source: 'Fannie Mae',
            target: '房利美',
            annotatedTarget: '房利美（Fannie Mae）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Fannie Mae updated its condo rules this week.',
    });

    expect(res.text).toBe('房利美（Fannie Mae） 本周更新了其公寓规则。');
  });

  it('protects same-entity full-name plus acronym source pairs with a single placeholder and restores one annotation', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          '[[[EG_TERM_0001]]] 宣布了规则调整。',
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
            source: 'Federal Housing Finance Agency',
            target: '联邦住房金融局',
            annotatedTarget: '联邦住房金融局（FHFA）',
            annotateFirstBodyOccurrence: true,
          },
          {
            source: 'FHFA',
            target: '联邦住房金融局',
            annotatedTarget: '联邦住房金融局（FHFA）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Federal Housing Finance Agency (FHFA) announced rule changes.',
    });

    expect(res.text).toBe('联邦住房金融局（FHFA） 宣布了规则调整。');
    expect(client.generateContent.mock.calls[0]?.[0]?.contents?.[0]?.parts?.[0]?.text).toContain('[[[EG_TERM_0001]]]');
    expect(client.generateContent.mock.calls[0]?.[0]?.contents?.[0]?.parts?.[0]?.text).not.toContain('[[[EG_TERM_0002]]]');
  });

  it('collapses manual duplicate parenthetical text that trails a retained placeholder', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          '[[[EG_TERM_0001]]]（房利美）更新了其公寓规则。',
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
            source: 'Fannie Mae',
            target: '房利美',
            annotatedTarget: '房利美（Fannie Mae）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Fannie Mae updated its condo rules.',
    });

    expect(res.text).toBe('房利美（Fannie Mae）更新了其公寓规则。');
  });

  it('collapses model-authored full-name plus acronym glosses into the canonical annotation', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({
        text: [
          '<<<EG_BLOCK:0001:PARAGRAPH>>>',
          '联邦住房金融局（Federal Housing Finance Agency，简称 FHFA）宣布了规则调整。',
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
            source: 'Federal Housing Finance Agency',
            target: '联邦住房金融局',
            annotatedTarget: '联邦住房金融局（FHFA）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'Federal Housing Finance Agency announced rule changes.',
    });

    expect(res.text).toBe('联邦住房金融局（FHFA）宣布了规则调整。');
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

  it('repairs the specific block when an earlier protected term is dropped but a later block still contains the same translated term', async () => {
    const client = {
      generateContent: vi
        .fn()
        .mockResolvedValueOnce({
          text: [
            '<<<EG_BLOCK:0001:PARAGRAPH>>>',
            '该机构修改了规则。',
            '<<<END_EG_BLOCK:0001>>>',
            '',
            '<<<EG_BLOCK:0002:PARAGRAPH>>>',
            '联邦住房金融局继续提供严格监管。',
            '<<<END_EG_BLOCK:0002>>>',
          ].join('\n'),
        })
        .mockResolvedValueOnce({
          text: [
            '<<<EG_BLOCK:0001:PARAGRAPH>>>',
            '该机构修改了规则。',
            '<<<END_EG_BLOCK:0001>>>',
            '',
            '<<<EG_BLOCK:0002:PARAGRAPH>>>',
            '联邦住房金融局继续提供严格监管。',
            '<<<END_EG_BLOCK:0002>>>',
          ].join('\n'),
        })
        .mockResolvedValueOnce({
          text: [
            '<<<EG_BLOCK:0001:PARAGRAPH>>>',
            '联邦住房金融局修改了规则。',
            '<<<END_EG_BLOCK:0001>>>',
            '',
            '<<<EG_BLOCK:0002:PARAGRAPH>>>',
            '联邦住房金融局继续提供严格监管。',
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
            source: 'FHFA',
            target: '联邦住房金融局',
            annotatedTarget: '联邦住房金融局（FHFA）',
            annotateFirstBodyOccurrence: true,
          },
        ],
      }),
    });

    const res = await svc.translateArticle({
      markdownContent: 'FHFA changed the rules.\n\nFHFA continues providing strict oversight.',
    });

    expect(res.text).toBe('联邦住房金融局（FHFA）修改了规则。\n\n联邦住房金融局继续提供严格监管。');
    expect(client.generateContent).toHaveBeenCalledTimes(3);
    expect(client.generateContent.mock.calls[2]?.[0]?.contents?.[0]?.parts?.[0]?.text).toContain('<<<EG_BLOCK:0001:PARAGRAPH>>>');
    expect(client.generateContent.mock.calls[2]?.[0]?.contents?.[0]?.parts?.[0]?.text).toContain('[[[EG_TERM_0001]]]');
  });

  it('repairs heading blocks when the model leaves an English subheading untranslated', async () => {
    const client = {
      generateContent: vi
        .fn()
        .mockResolvedValueOnce({
          text: [
            '<<<EG_BLOCK:0001:HEADING:2>>>',
            "What's in the new rules?",
            '<<<END_EG_BLOCK:0001>>>',
            '',
            '<<<EG_BLOCK:0002:PARAGRAPH>>>',
            '自 2027 年起，储备金要求将进一步提高。',
            '<<<END_EG_BLOCK:0002>>>',
          ].join('\n'),
        })
        .mockResolvedValueOnce({
          text: [
            '<<<EG_BLOCK:0001:HEADING:2>>>',
            '新规包含哪些内容？',
            '<<<END_EG_BLOCK:0001>>>',
            '',
            '<<<EG_BLOCK:0002:PARAGRAPH>>>',
            '自 2027 年起，储备金要求将进一步提高。',
            '<<<END_EG_BLOCK:0002>>>',
          ].join('\n'),
        }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });

    const res = await svc.translateArticle({
      markdownContent: "## What's in the new rules?\n\nReserve requirements will increase starting in 2027.",
    });

    expect(res.text).toBe('## 新规包含哪些内容？\n\n自 2027 年起，储备金要求将进一步提高。');
    expect(client.generateContent).toHaveBeenCalledTimes(2);
    expect(client.generateContent.mock.calls[1]?.[0]?.contents?.[0]?.parts?.[0]?.text).toContain('BLOCK 0001');
    expect(client.generateContent.mock.calls[1]?.[0]?.contents?.[0]?.parts?.[0]?.text).toContain(
      "What's in the new rules?"
    );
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

  it('startTitleGeneration uses translated article as a single title seed input', async () => {
    const history: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed' }] },
      { role: 'model', parts: [{ text: '标题' }] },
    ];
    const sendMessage = vi.fn().mockResolvedValue({ text: '标题', history });
    const createChat = vi.fn().mockReturnValue({
      sendMessage,
    });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });
    const res = await svc.startTitleGeneration({
      articleText: '这是一篇完整中文译文。',
      sourceUrl: 'https://example.com/story',
      fallbackTitle: '原题',
    });
    expect(res.title).toBe('标题');
    expect(res.history).toEqual([
      {
        role: 'user',
        parts: [{
          text: [
            '原文标题（仅供参考）：原题',
            '原文链接：https://example.com/story',
            '已翻译中文正文摘录（供标题再生参考）：',
            '这是一篇完整中文译文。',
          ].join('\n'),
        }],
      },
      { role: 'model', parts: [{ text: '标题' }] },
    ]);
    expect(createChat).toHaveBeenCalledWith({ model: 'gemini-3.1-pro-preview' });
    expect(sendMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        message: expect.stringContaining('TITLE_PROMPT'),
        config: expect.objectContaining({ maxOutputTokens: 2048 }),
      })
    );
    expect(sendMessage.mock.calls[0]?.[0]?.message).toContain('这是一篇完整中文译文。');
    expect(sendMessage.mock.calls[0]?.[0]?.message).toContain('原文标题（仅供参考）：原题');
    expect(sendMessage.mock.calls[0]?.[0]?.message).toContain('原文链接：https://example.com/story');
  });

  it('startTitleGeneration stores a compact article seed for later regeneration', async () => {
    const history: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'very long original prompt' }] },
      { role: 'model', parts: [{ text: '标题' }] },
    ];
    const sendMessage = vi.fn().mockResolvedValue({ text: '标题', history });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });

    const longArticle = `第一段${'很长的正文'.repeat(900)}`;
    const res = await svc.startTitleGeneration({
      articleText: longArticle,
      sourceUrl: 'https://example.com/story',
      fallbackTitle: '原题',
    });

    expect(res.history[0]?.parts[0]?.text).toContain('已翻译中文正文摘录（供标题再生参考）：');
    expect(res.history[0]?.parts[0]?.text.length).toBeLessThan(longArticle.length);
    expect(res.history[0]?.parts[0]?.text).not.toContain('TITLE_PROMPT');
  });

  it('startTitleGeneration sanitizes draft labels, quotes, and placeholder lines from model output', async () => {
    const returnedHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed' }] },
      {
        role: 'model',
        parts: [{
          text: '"你的房子、税单、月供或持有成本，可能正被某个变化碰到"\n*Draft 6:* 美国房贷利率连涨5周，你接下来的买房更难了',
        }],
      },
    ];
    const sendMessage = vi.fn().mockResolvedValue({
      text: '"你的房子、税单、月供或持有成本，可能正被某个变化碰到"\n*Draft 6:* 美国房贷利率连涨5周，你接下来的买房更难了',
      history: returnedHistory,
    });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });

    const res = await svc.startTitleGeneration({
      articleText: '这是一篇完整中文译文。',
      sourceUrl: 'https://example.com/story',
      fallbackTitle: '原题',
    });

    expect(res.title).toBe('美国房贷利率连涨5周，你接下来的买房更难了');
    expect(res.history).toEqual([
      {
        role: 'user',
        parts: [{
          text: [
            '原文标题（仅供参考）：原题',
            '原文链接：https://example.com/story',
            '已翻译中文正文摘录（供标题再生参考）：',
            '这是一篇完整中文译文。',
          ].join('\n'),
        }],
      },
      { role: 'model', parts: [{ text: '美国房贷利率连涨5周，你接下来的买房更难了' }] },
    ]);
  });

  it('startTitleGeneration sanitizes alphabetic draft labels and trailing char counts', async () => {
    const returnedHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed' }] },
      {
        role: 'model',
        parts: [{
          text: 'Draft B:* 美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？ (30 chars)',
        }],
      },
    ];
    const sendMessage = vi.fn().mockResolvedValue({
      text: 'Draft B:* 美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？ (30 chars)',
      history: returnedHistory,
    });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });

    const res = await svc.startTitleGeneration({
      articleText: '这是一篇完整中文译文。',
      sourceUrl: 'https://example.com/story',
      fallbackTitle: '原题',
    });

    expect(res.title).toBe('美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？');
    expect(res.history).toEqual([
      {
        role: 'user',
        parts: [{
          text: [
            '原文标题（仅供参考）：原题',
            '原文链接：https://example.com/story',
            '已翻译中文正文摘录（供标题再生参考）：',
            '这是一篇完整中文译文。',
          ].join('\n'),
        }],
      },
      { role: 'model', parts: [{ text: '美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？' }] },
    ]);
  });

  it('startTitleGeneration extracts title from JSON output', async () => {
    const returnedHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed' }] },
      {
        role: 'model',
        parts: [{
          text: '{"title":"美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？"}',
        }],
      },
    ];
    const sendMessage = vi.fn().mockResolvedValue({
      text: '{"title":"美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？"}',
      history: returnedHistory,
    });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });

    const res = await svc.startTitleGeneration({
      articleText: '这是一篇完整中文译文。',
      sourceUrl: 'https://example.com/story',
      fallbackTitle: '原题',
    });

    expect(res.title).toBe('美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？');
    expect(res.history).toEqual([
      {
        role: 'user',
        parts: [{
          text: [
            '原文标题（仅供参考）：原题',
            '原文链接：https://example.com/story',
            '已翻译中文正文摘录（供标题再生参考）：',
            '这是一篇完整中文译文。',
          ].join('\n'),
        }],
      },
      { role: 'model', parts: [{ text: '美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？' }] },
    ]);
  });

  it('startTitleGeneration retries once when the first output is prompt echo garbage', async () => {
    const secondHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed' }] },
      { role: 'model', parts: [{ text: '卖判断" (buying/selling decisions).' }] },
      { role: 'user', parts: [{ text: 'repair' }] },
      { role: 'model', parts: [{ text: '美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？' }] },
    ];
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({
        text: '卖判断" (buying/selling decisions).',
        history: [
          { role: 'user', parts: [{ text: 'seed' }] },
          { role: 'model', parts: [{ text: '卖判断" (buying/selling decisions).' }] },
        ],
      })
      .mockResolvedValueOnce({
        text: '美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？',
        history: secondHistory,
      });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });

    const res = await svc.startTitleGeneration({
      articleText: '这是一篇完整中文译文。',
      sourceUrl: 'https://example.com/story',
      fallbackTitle: '原题',
    });

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1]?.[0]?.message).toContain('上一条输出还混入了提示词里的说明词');
    expect(res.title).toBe('美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？');
    expect(res.history).toEqual([
      {
        role: 'user',
        parts: [{
          text: [
            '原文标题（仅供参考）：原题',
            '原文链接：https://example.com/story',
            '已翻译中文正文摘录（供标题再生参考）：',
            '这是一篇完整中文译文。',
          ].join('\n'),
        }],
      },
      { role: 'model', parts: [{ text: '美国房贷利率连涨五周，你的月供和买房计划是不是得跟着变了？' }] },
    ]);
  });

  it('startTitleGeneration retries once when the first title looks incomplete', async () => {
    const secondHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed' }] },
      { role: 'model', parts: [{ text: '美联储降息生变，中东局势一动，你接下来的' }] },
      { role: 'user', parts: [{ text: 'repair' }] },
      { role: 'model', parts: [{ text: '美联储降息生变，中东局势一动，你接下来的买房和月供会不会被打乱？' }] },
    ];
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({
        text: '美联储降息生变，中东局势一动，你接下来的',
        history: [
          { role: 'user', parts: [{ text: 'seed' }] },
          { role: 'model', parts: [{ text: '美联储降息生变，中东局势一动，你接下来的' }] },
        ],
      })
      .mockResolvedValueOnce({
        text: '美联储降息生变，中东局势一动，你接下来的买房和月供会不会被打乱？',
        history: secondHistory,
      });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_prompts.txt': 'TITLE_PROMPT' });

    const res = await svc.startTitleGeneration({
      articleText: '这是一篇完整中文译文。',
      sourceUrl: 'https://example.com/story',
      fallbackTitle: '原题',
    });

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(res.title).toBe('美联储降息生变，中东局势一动，你接下来的买房和月供会不会被打乱？');
  });

  it('regenerateTitle only keeps the article seed and latest previous title', async () => {
    const rawReturnedHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed article' }] },
      { role: 'model', parts: [{ text: '标题 4' }] },
      { role: 'user', parts: [{ text: 'retry prompt' }] },
      { role: 'model', parts: [{ text: '新标题' }] },
    ];
    const sendMessage = vi.fn().mockResolvedValue({ text: '新标题', history: rawReturnedHistory });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_regenerate_prompts.txt': 'TITLE_RETRY_PROMPT' });
    const currentHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed article' }] },
      { role: 'model', parts: [{ text: '标题 1' }] },
      { role: 'user', parts: [{ text: 'retry 1' }] },
      { role: 'model', parts: [{ text: '标题 2' }] },
      { role: 'user', parts: [{ text: 'retry 2' }] },
      { role: 'model', parts: [{ text: '标题 3' }] },
      { role: 'user', parts: [{ text: 'retry 3' }] },
      { role: 'model', parts: [{ text: '标题 4' }] },
    ];
    const res = await svc.regenerateTitle(currentHistory, {
      sourceUrl: 'https://example.com',
      fallbackTitle: '原题',
    });
    expect(res.title).toBe('新标题');
    expect(res.history).toEqual([
      { role: 'user', parts: [{ text: 'seed article' }] },
      { role: 'model', parts: [{ text: '新标题' }] },
    ]);
    expect(createChat).toHaveBeenCalledWith({
      model: 'gemini-3.1-pro-preview',
      history: [
        { role: 'user', parts: [{ text: 'seed article' }] },
        { role: 'model', parts: [{ text: '标题 4' }] },
      ],
    });
    expect(sendMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        message: expect.stringContaining('TITLE_RETRY_PROMPT'),
        config: expect.objectContaining({ maxOutputTokens: 2048 }),
      })
    );
  });

  it('regenerateTitle sanitizes markdown list markers and returns one clean title line', async () => {
    const rawReturnedHistory: ChatHistory[] = [
      { role: 'user', parts: [{ text: 'seed article' }] },
      { role: 'model', parts: [{ text: '标题 4' }] },
      { role: 'user', parts: [{ text: 'retry prompt' }] },
      { role: 'model', parts: [{ text: '  *  美国楼市又有新变化，你的贷款和持有成本可能先变  ' }] },
    ];
    const sendMessage = vi.fn().mockResolvedValue({
      text: '  *  美国楼市又有新变化，你的贷款和持有成本可能先变  ',
      history: rawReturnedHistory,
    });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_regenerate_prompts.txt': 'TITLE_RETRY_PROMPT' });

    const res = await svc.regenerateTitle(
      [
        { role: 'user', parts: [{ text: 'seed article' }] },
        { role: 'model', parts: [{ text: '标题 4' }] },
      ],
      {
        sourceUrl: 'https://example.com',
        fallbackTitle: '原题',
      }
    );

    expect(res.title).toBe('美国楼市又有新变化，你的贷款和持有成本可能先变');
    expect(res.history).toEqual([
      { role: 'user', parts: [{ text: 'seed article' }] },
      { role: 'model', parts: [{ text: '美国楼市又有新变化，你的贷款和持有成本可能先变' }] },
    ]);
  });

  it('regenerateTitle extracts title from JSON output', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      text: '{"title":"佛州真要动房产税了，你最先感受到的可能是税单"}',
      history: [
        { role: 'user', parts: [{ text: 'seed article' }] },
        { role: 'model', parts: [{ text: '标题 4' }] },
        { role: 'user', parts: [{ text: 'retry prompt' }] },
        { role: 'model', parts: [{ text: '{"title":"佛州真要动房产税了，你最先感受到的可能是税单"}' }] },
      ],
    });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_regenerate_prompts.txt': 'TITLE_RETRY_PROMPT' });

    const res = await svc.regenerateTitle(
      [
        { role: 'user', parts: [{ text: 'seed article' }] },
        { role: 'model', parts: [{ text: '标题 4' }] },
      ],
      {
        sourceUrl: 'https://example.com',
        fallbackTitle: '原题',
      }
    );

    expect(res.title).toBe('佛州真要动房产税了，你最先感受到的可能是税单');
    expect(res.history).toEqual([
      { role: 'user', parts: [{ text: 'seed article' }] },
      { role: 'model', parts: [{ text: '佛州真要动房产税了，你最先感受到的可能是税单' }] },
    ]);
  });

  it('regenerateTitle retries once when the first output still echoes prompt fragments', async () => {
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({
        text: '卖判断" (buying/selling decisions).',
        history: [
          { role: 'user', parts: [{ text: 'seed article' }] },
          { role: 'model', parts: [{ text: '标题 4' }] },
          { role: 'user', parts: [{ text: 'retry prompt' }] },
          { role: 'model', parts: [{ text: '卖判断" (buying/selling decisions).' }] },
        ],
      })
      .mockResolvedValueOnce({
        text: '佛州真要动房产税了，你最先感受到的可能是税单',
        history: [
          { role: 'user', parts: [{ text: 'seed article' }] },
          { role: 'model', parts: [{ text: '标题 4' }] },
          { role: 'user', parts: [{ text: 'retry prompt' }] },
          { role: 'model', parts: [{ text: '卖判断" (buying/selling decisions).' }] },
          { role: 'user', parts: [{ text: 'repair prompt' }] },
          { role: 'model', parts: [{ text: '佛州真要动房产税了，你最先感受到的可能是税单' }] },
        ],
      });
    const createChat = vi.fn().mockReturnValue({ sendMessage });
    const client = {
      generateContent: vi.fn(),
      createChat,
    };
    const svc = new TranslatorService(client, mockSettings({ geminiModel: 'gemini-3.1-flash-lite-preview' }));
    mockPromptFiles({ 'asset/title_regenerate_prompts.txt': 'TITLE_RETRY_PROMPT' });

    const res = await svc.regenerateTitle(
      [
        { role: 'user', parts: [{ text: 'seed article' }] },
        { role: 'model', parts: [{ text: '标题 4' }] },
      ],
      {
        sourceUrl: 'https://example.com',
        fallbackTitle: '原题',
      }
    );

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[1]?.[0]?.message).toContain('上一条输出还混入了提示词里的说明词');
    expect(res.title).toBe('佛州真要动房产税了，你最先感受到的可能是税单');
    expect(res.history).toEqual([
      { role: 'user', parts: [{ text: 'seed article' }] },
      { role: 'model', parts: [{ text: '佛州真要动房产税了，你最先感受到的可能是税单' }] },
    ]);
  });
});
