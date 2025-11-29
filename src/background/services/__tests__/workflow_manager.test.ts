/* eslint-env node */
import { describe, expect, it, vi } from 'vitest';

import { WorkflowManager } from '../workflow_manager';
import { ImageCache } from '../image_cache';
import { MemoryStore } from '../../repositories/memory_store';

import type {
  ArticleItem,
  ImageAsset,
  WorkflowContext,
  WorkflowStep,
  WorkflowStatus,
} from '../../../types/models';

const heading: ArticleItem = { kind: 'heading', level: 2, text: 'Title' };
const para: ArticleItem = { kind: 'paragraph', text: 'Body' };
const img1: ArticleItem = { kind: 'image', sequence: 1, url: 'http://a/img1.jpg' };
const img2: ArticleItem = { kind: 'image', sequence: 2, url: 'http://a/img2.jpg' };
const items: ArticleItem[] = [heading, para, img1, img2];

const makeManager = (overrides?: Partial<WorkflowManager['deps']>) => {
  const store = new MemoryStore();
  const imageCache = new ImageCache(store);
  const translator = {
    translateArticle: vi.fn().mockResolvedValue({ text: '译文', conversation: [] }),
    startTitleGeneration: vi.fn().mockResolvedValue({ title: '新标题', history: [] }),
    regenerateTitle: vi.fn().mockResolvedValue({ title: '再生标题', history: [] }),
  };
  const wechat = {
    uploadCoverImage: vi.fn().mockResolvedValue({ mediaId: 'mid-cover', url: 'https://cdn/cover.jpg' }),
    uploadArticleImage: vi.fn().mockResolvedValue('https://cdn/img.jpg'),
    createDraft: vi.fn().mockResolvedValue({ mediaId: 'mid' }),
    updateDraftTitle: vi.fn(),
  };
  const formatter = {
    format: vi.fn().mockReturnValue({ html: '<p>译文</p>', markdown: null }),
  };
  const settingsRepo = {
    load: vi.fn(),
  } as { load: () => Promise<unknown> };
  const broadcast = vi.fn();
  const manager = new WorkflowManager({
    store,
    translator,
    wechat,
    formatter,
    settingsRepo,
    imageCache,
    broadcast,
    ...(overrides ?? {}),
  });
  return { manager, store, translator, wechat, formatter, broadcast };
};

const getWorkflow = (ctx: WorkflowContext | undefined) => ({
  status: ctx?.workflow?.status as WorkflowStatus,
  step: ctx?.workflow?.currentStep as WorkflowStep,
  steps: ctx?.workflow?.steps,
});

describe('WorkflowManager', () => {
  it('runs happy path to complete', async () => {
    const { manager, store, broadcast } = makeManager();
    global.fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8), headers: { get: () => 'image/jpeg' } });
    const ctx = await manager.start(1, { sourceUrl: 'https://x', items });
    const wf = getWorkflow(ctx);
    expect(wf.status).toBe('success');
    expect(wf.step).toBe('complete');
    expect(wf.steps?.publishing.status).toBe('done');
    expect(store.getContext(1)?.cachedImages.length).toBe(2);
    expect(broadcast).toHaveBeenCalled();
  });

  it('retries after preparing failure', async () => {
    const { manager, translator } = makeManager();
    translator.translateArticle.mockRejectedValueOnce(new Error('fail once'));
    await manager.start(1, { sourceUrl: 'https://x', items });
    let ctx = manager.getContext(1);
    expect(ctx?.workflow?.status).toBe('error');
    expect(ctx?.workflow?.currentStep).toBe('preparing');

    translator.translateArticle.mockResolvedValueOnce('译文');
    await manager.retry(1);
    ctx = manager.getContext(1);
    expect(ctx?.workflow?.status).toBe('success');
    expect(ctx?.workflow?.currentStep).toBe('complete');
  });

  it('regenerateTitle keeps step and images untouched', async () => {
    const { manager, translator, store } = makeManager();
    await manager.start(1, { sourceUrl: 'https://x', items });
    const beforeImages: ImageAsset[] = store.getContext(1)?.cachedImages ?? [];
    translator.regenerateTitle.mockResolvedValueOnce({ title: '新的标题', history: [{ role: 'user', parts: [{ text: 'hi' }] }] });

    const beforeStep = store.getContext(1)?.workflow?.currentStep;
    await manager.regenerateTitle(1);
    const ctx = store.getContext(1);
    expect(ctx?.titleTask?.text).toBe('新的标题');
    expect(ctx?.workflow?.currentStep).toBe(beforeStep);
    expect(ctx?.cachedImages).toEqual(beforeImages);
  });
});
