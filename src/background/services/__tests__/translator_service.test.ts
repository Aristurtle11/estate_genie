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

describe('TranslatorService', () => {
  it('throws when api key missing', async () => {
    const client = {
      generateContent: vi.fn(),
      createChat: vi.fn(),
    } as any;
    const svc = new TranslatorService(client, mockSettings({ geminiApiKey: undefined }));
    await expect(svc.translateArticle('hi')).rejects.toThrow('gemini_api_key_missing');
  });

  it('translates article successfully', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({ text: '翻译结果' }),
      createChat: vi.fn(),
    } as any;
    const svc = new TranslatorService(client, mockSettings());
    const res = await svc.translateArticle('hello', { temperature: 0.5 });
    expect(res).toBe('翻译结果');
    expect(client.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-2.5-pro',
        contents: 'hello',
        config: expect.objectContaining({ temperature: 0.5 }),
      })
    );
  });

  it('raises error on empty text with finishReason', async () => {
    const client = {
      generateContent: vi.fn().mockResolvedValue({ text: '', finishReason: 'blocked' }),
      createChat: vi.fn(),
    } as any;
    const svc = new TranslatorService(client, mockSettings());
    await expect(svc.translateArticle('hello')).rejects.toThrow('blocked');
  });

  it('startTitleGeneration returns title and history', async () => {
    const history: ChatHistory[] = [{ role: 'user', parts: [{ text: 'hi' }] }];
    const client = {
      generateContent: vi.fn(),
      createChat: vi.fn().mockReturnValue({
        sendMessage: vi.fn().mockResolvedValue({ text: '标题', history }),
      }),
    } as any;
    const svc = new TranslatorService(client, mockSettings());
    const res = await svc.startTitleGeneration('orig');
    expect(res.title).toBe('标题');
    expect(res.history).toBe(history);
  });

  it('regenerateTitle uses existing history and returns new history', async () => {
    const newHistory: ChatHistory[] = [{ role: 'model', parts: [{ text: 'new' }] }];
    const sendMessage = vi.fn().mockResolvedValue({ text: '新标题', history: newHistory });
    const client = {
      generateContent: vi.fn(),
      createChat: vi.fn().mockReturnValue({ sendMessage }),
    } as any;
    const svc = new TranslatorService(client, mockSettings());
    const res = await svc.regenerateTitle([{ role: 'user', parts: [{ text: 'old' }] }]);
    expect(res.title).toBe('新标题');
    expect(res.history).toBe(newHistory);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Regenerate title' })
    );
  });
});
