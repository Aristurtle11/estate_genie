import { describe, expect, it, vi } from 'vitest';

import { TranslatorService } from '../translator_service';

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
  (globalThis as any).fetch = vi.fn().mockImplementation(async (input: string) => ({
    ok: true,
    text: () => Promise.resolve(files[input] ?? ''),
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
      generateContent: vi.fn().mockResolvedValue({ text: '翻译结果' }),
      createChat: vi.fn(),
    };
    const svc = new TranslatorService(client, mockSettings());
    mockPromptFiles({ 'asset/translate_prompts.txt': 'PROMPT' });
    const res = await svc.translateArticle({ markdownContent: 'hello', config: { temperature: 0.5 } });
    expect(res.text).toBe('翻译结果');
    expect(client.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-2.5-pro',
        contents: expect.any(Array),
        config: expect.objectContaining({ temperature: 0.5 }),
      })
    );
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
