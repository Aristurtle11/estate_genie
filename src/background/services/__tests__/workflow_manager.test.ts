/* eslint-env node */
import { describe, expect, it, vi } from 'vitest';

import { WorkflowManager } from '../workflow_manager';
import { ImageCache } from '../image_cache';
import { MemoryStore } from '../../repositories/memory_store';
import { MessageType } from '../../../types/messages';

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
const sponsorImg: ArticleItem = {
  kind: 'image',
  sequence: 3,
  url: 'http://a/sponsor.jpg',
  isSponsor: true,
};
const cardImg: ArticleItem = {
  kind: 'image',
  sequence: 4,
  url: 'http://a/card.jpg',
  isBusinessCard: true,
};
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
  const broadcast = vi.fn();
  const manager = new WorkflowManager({
    store,
    translator,
    wechat,
    formatter,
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
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8), headers: { get: () => 'image/jpeg' } });
    const ctx = await manager.start(1, { sourceUrl: 'https://x', items });
    const wf = getWorkflow(ctx);
    expect(wf.status).toBe('success');
    expect(wf.step).toBe('complete');
    expect(wf.steps?.publishing.status).toBe('done');
    expect(ctx.workflow?.startedAt).toBeTruthy();
    expect(ctx.workflow?.completedAt).toBeTruthy();
    expect(store.getContext(1)?.cachedImages.length).toBe(2);
    expect(broadcast).toHaveBeenCalled();
  });

  it('retries after preparing failure', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-26T12:00:00Z'));
    const { manager, translator } = makeManager();
    translator.translateArticle.mockRejectedValueOnce(new Error('fail once'));
    await manager.start(1, { sourceUrl: 'https://x', items });
    let ctx = manager.getContext(1);
    expect(ctx?.workflow?.status).toBe('error');
    expect(ctx?.workflow?.currentStep).toBe('preparing');
    const failedStartedAt = ctx?.workflow?.startedAt;
    const failedCompletedAt = ctx?.workflow?.completedAt;
    expect(failedStartedAt).toBeTruthy();
    expect(failedCompletedAt).toBeTruthy();

    vi.setSystemTime(new Date('2026-03-26T12:00:05Z'));
    translator.translateArticle.mockResolvedValueOnce('译文');
    await manager.retry(1);
    ctx = manager.getContext(1);
    expect(ctx?.workflow?.status).toBe('success');
    expect(ctx?.workflow?.currentStep).toBe('complete');
    expect(ctx?.workflow?.startedAt).toBeTruthy();
    expect(ctx?.workflow?.startedAt).not.toBe(failedStartedAt);
    expect(ctx?.workflow?.completedAt).toBeTruthy();
    vi.useRealTimers();
  });

  it('regenerateTitle keeps step and images untouched', async () => {
    const { manager, translator, store } = makeManager();
    translator.startTitleGeneration.mockResolvedValueOnce({
      title: '新标题',
      history: [{ role: 'user', parts: [{ text: 'seed' }] }],
    });
    await manager.start(1, { sourceUrl: 'https://x', items });
    const beforeImages: ImageAsset[] = store.getContext(1)?.cachedImages ?? [];
    translator.regenerateTitle.mockResolvedValueOnce({ title: '新的标题', history: [{ role: 'user', parts: [{ text: 'hi' }] }] });

    const beforeStep = store.getContext(1)?.workflow?.currentStep;
    await manager.regenerateTitle(1);
    const ctx = store.getContext(1);
    expect(ctx?.titleTask?.text).toBe('新的标题');
    expect(ctx?.generatedTitles?.map((item) => item.text)).toEqual(['新标题', '新的标题']);
    expect(ctx?.generatedTitles?.[0]?.source).toBe('initial');
    expect(ctx?.generatedTitles?.[1]?.source).toBe('regenerated');
    expect(ctx?.workflow?.currentStep).toBe(beforeStep);
    expect(ctx?.cachedImages).toEqual(beforeImages);
  });

  it('passes translated text to first title generation instead of translation conversation', async () => {
    const { manager, translator } = makeManager();

    await manager.start(1, { sourceUrl: 'https://x', items });

    expect(translator.startTitleGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        articleText: '译文',
        sourceUrl: 'https://x',
        fallbackTitle: '未命名',
      })
    );
    expect(translator.startTitleGeneration.mock.calls[0]?.[0]).not.toHaveProperty('conversation');
  });

  it('stores the first generated title in generatedTitles', async () => {
    const { manager, store } = makeManager();

    await manager.start(1, { sourceUrl: 'https://x', items });

    expect(store.getContext(1)?.generatedTitles?.map((item) => item.text)).toEqual(['新标题']);
    expect(store.getContext(1)?.generatedTitles?.[0]?.source).toBe('initial');
  });

  it('marks first title generation working while preparing is still in progress', async () => {
    const { manager, translator, store } = makeManager();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
      headers: { get: () => 'image/jpeg' },
    });

    let resolveTranslate!: (value: { text: string; conversation: [] }) => void;
    translator.translateArticle.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveTranslate = resolve as typeof resolveTranslate;
      })
    );

    const pending = manager.start(1, { sourceUrl: 'https://x', items });

    expect(store.getContext(1)?.workflow?.status).toBe('running');
    expect(store.getContext(1)?.workflow?.currentStep).toBe('preparing');
    expect(store.getContext(1)?.translation?.status).toBe('working');
    expect(store.getContext(1)?.titleTask?.status).toBe('working');

    resolveTranslate({ text: '译文', conversation: [] });
    await pending;

    expect(store.getContext(1)?.titleTask?.status).toBe('done');
    expect(store.getContext(1)?.titleTask?.text).toBe('新标题');
  });

  it('regenerateTitle marks title task working while request is pending', async () => {
    const { manager, translator, store } = makeManager();
    store.updateContext(1, {
      sourceUrl: 'https://x',
      items,
      counts: { paragraphs: 1, images: 2, headings: 1 },
      cachedImages: [
        { sequence: 1, url: 'http://a/img1.jpg', uploadStrategy: 'permanent' },
        { sequence: 2, url: 'http://a/img2.jpg', uploadStrategy: 'buffer' },
      ],
      title: '当前标题',
      titleTask: { status: 'done', text: '当前标题', updatedAt: '2026-04-01T00:00:00.000Z' },
      titleSession: { history: [{ role: 'user', parts: [{ text: 'old' }] }], originalContentSample: 'sample' },
      workflow: {
        status: 'success',
        currentStep: 'complete',
        steps: {
          extracting: { status: 'done' },
          preparing: { status: 'done' },
          uploading: { status: 'done' },
          formatting: { status: 'done' },
          publishing: { status: 'done' },
          complete: { status: 'done' },
          unknown: { status: 'pending' },
        },
      },
    });

    type ResolveTitleRequest = (value: {
      title: string;
      history: { role: 'user'; parts: { text: string }[] }[];
    }) => void;
    let resolveRequest!: ResolveTitleRequest;
    translator.regenerateTitle.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );

    const pending = manager.regenerateTitle(1);

    expect(store.getContext(1)?.titleTask?.status).toBe('working');
    expect(store.getContext(1)?.titleTask?.text).toBe('当前标题');

    resolveRequest({ title: '新的标题', history: [{ role: 'user', parts: [{ text: 'new' }] }] });
    await pending;

    expect(store.getContext(1)?.titleTask?.status).toBe('done');
    expect(store.getContext(1)?.titleTask?.text).toBe('新的标题');
  });

  it('broadcasts regenerated title before draft title sync finishes', async () => {
    const { manager, translator, wechat, store, broadcast } = makeManager();
    store.updateContext(1, {
      sourceUrl: 'https://x',
      items,
      counts: { paragraphs: 1, images: 2, headings: 1 },
      cachedImages: [
        { sequence: 1, url: 'http://a/img1.jpg', uploadStrategy: 'permanent' },
        { sequence: 2, url: 'http://a/img2.jpg', uploadStrategy: 'buffer' },
      ],
      title: '当前标题',
      generatedTitles: [
        { text: '当前标题', createdAt: '2026-04-01T00:00:00.000Z', source: 'initial' },
      ],
      titleTask: { status: 'done', text: '当前标题', updatedAt: '2026-04-01T00:00:00.000Z' },
      titleSession: { history: [{ role: 'user', parts: [{ text: 'old' }] }], originalContentSample: 'sample' },
      wechatDraft: {
        media_id: 'draft-1',
        payload: {
          articles: [{
            title: '当前标题',
            content: '<p>content</p>',
            digest: 'digest',
            thumb_media_id: 'thumb-1',
            content_source_url: 'https://x',
            need_open_comment: 1,
            only_fans_can_comment: 0,
          }],
        },
      },
      workflow: {
        status: 'success',
        currentStep: 'complete',
        steps: {
          extracting: { status: 'done' },
          preparing: { status: 'done' },
          uploading: { status: 'done' },
          formatting: { status: 'done' },
          publishing: { status: 'done' },
          complete: { status: 'done' },
          unknown: { status: 'pending' },
        },
      },
    });

    let resolveDraftSync!: () => void;
    wechat.updateDraftTitle.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveDraftSync = resolve;
      })
    );
    translator.regenerateTitle.mockResolvedValueOnce({
      title: '更强的新标题',
      history: [{ role: 'user', parts: [{ text: 'new' }] }],
    });

    const pending = manager.regenerateTitle(1);
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getContext(1)?.titleTask?.status).toBe('done');
    expect(store.getContext(1)?.titleTask?.text).toBe('更强的新标题');
    expect(store.getContext(1)?.generatedTitles?.map((item) => item.text)).toEqual(['当前标题', '更强的新标题']);
    expect(broadcast).toHaveBeenCalledWith(
      MessageType.ContentUpdated,
      expect.objectContaining({
        payload: expect.objectContaining({
          title: '更强的新标题',
          titleTask: expect.objectContaining({ text: '更强的新标题', status: 'done' }),
        }),
      })
    );

    resolveDraftSync();
    await pending;
  });

  it('selects a previous title as current and syncs it to the draft', async () => {
    const { manager, wechat, store, broadcast } = makeManager();
    store.updateContext(1, {
      sourceUrl: 'https://x',
      items,
      counts: { paragraphs: 1, images: 2, headings: 1 },
      cachedImages: [
        { sequence: 1, url: 'http://a/img1.jpg', uploadStrategy: 'permanent' },
        { sequence: 2, url: 'http://a/img2.jpg', uploadStrategy: 'buffer' },
      ],
      title: '第三个标题',
      generatedTitles: [
        { text: '第一个标题', createdAt: '2026-04-01T00:00:00.000Z', source: 'initial' },
        { text: '第二个标题', createdAt: '2026-04-01T00:01:00.000Z', source: 'regenerated' },
        { text: '第三个标题', createdAt: '2026-04-01T00:02:00.000Z', source: 'regenerated' },
      ],
      activeGeneratedTitleIndex: 2,
      titleTask: { status: 'done', text: '第三个标题', updatedAt: '2026-04-01T00:02:00.000Z' },
      titleSession: {
        history: [
          { role: 'user', parts: [{ text: 'seed text' }] },
          { role: 'model', parts: [{ text: '第三个标题' }] },
        ],
        originalContentSample: 'sample',
      },
      wechatDraft: {
        media_id: 'draft-1',
        payload: {
          articles: [{
            title: '第三个标题',
            content: '<p>content</p>',
            digest: 'digest',
            thumb_media_id: 'thumb-1',
            content_source_url: 'https://x',
            need_open_comment: 1,
            only_fans_can_comment: 0,
          }],
        },
      },
      workflow: {
        status: 'success',
        currentStep: 'complete',
        steps: {
          extracting: { status: 'done' },
          preparing: { status: 'done' },
          uploading: { status: 'done' },
          formatting: { status: 'done' },
          publishing: { status: 'done' },
          complete: { status: 'done' },
          unknown: { status: 'pending' },
        },
      },
    });

    await manager.selectGeneratedTitle(1, 0);

    const ctx = store.getContext(1);
    expect(ctx?.title).toBe('第一个标题');
    expect(ctx?.titleTask?.text).toBe('第一个标题');
    expect(ctx?.activeGeneratedTitleIndex).toBe(0);
    expect(ctx?.titleSession?.history).toEqual([
      { role: 'user', parts: [{ text: 'seed text' }] },
      { role: 'model', parts: [{ text: '第一个标题' }] },
    ]);
    expect(wechat.updateDraftTitle).toHaveBeenCalledWith(
      'draft-1',
      0,
      expect.objectContaining({ title: '第一个标题' })
    );
    expect(broadcast).toHaveBeenCalledWith(
      MessageType.ContentUpdated,
      expect.objectContaining({
        payload: expect.objectContaining({
          title: '第一个标题',
          activeGeneratedTitleIndex: 0,
        }),
      })
    );
  });

  it('regenerateTitle surfaces missing title history instead of silently returning', async () => {
    const { manager, store } = makeManager();
    store.updateContext(1, {
      sourceUrl: 'https://x',
      items,
      counts: { paragraphs: 1, images: 2, headings: 1 },
      cachedImages: [],
      title: '当前标题',
      titleTask: { status: 'done', text: '当前标题', updatedAt: '2026-04-01T00:00:00.000Z' },
      workflow: {
        status: 'success',
        currentStep: 'complete',
        steps: {
          extracting: { status: 'done' },
          preparing: { status: 'done' },
          uploading: { status: 'done' },
          formatting: { status: 'done' },
          publishing: { status: 'done' },
          complete: { status: 'done' },
          unknown: { status: 'pending' },
        },
      },
    });

    await manager.regenerateTitle(1);

    expect(store.getContext(1)?.titleTask?.status).toBe('error');
    expect(store.getContext(1)?.titleTask?.error).toBeTruthy();
  });

  it('excludes sponsor and business card images from translation markdown', async () => {
    const { manager, translator } = makeManager();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
      headers: { get: () => 'image/jpeg' },
    });
    const mixedItems: ArticleItem[] = [heading, para, img1, sponsorImg, cardImg];

    await manager.start(1, { sourceUrl: 'https://x', items: mixedItems });

    const args = translator.translateArticle.mock.calls[0]?.[0];
    const markdown = args?.markdownContent ?? '';
    expect(markdown).toContain('http://a/img1.jpg');
    expect(markdown).not.toContain('http://a/sponsor.jpg');
    expect(markdown).not.toContain('http://a/card.jpg');
  });
});
