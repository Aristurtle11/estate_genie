import type { IMemoryStore } from '@/background/repositories/memory_store';
import type { ITranslatorService } from '@/background/services/translator_service';
import type { IWeChatService } from '@/background/services/wechat_service';
import type { IFormatterService } from '@/background/services/formatter_service';
import type { ImageCache } from '@/background/services/image_cache';

import { MessageType } from '@/types/messages';
import {
  type ArticleItem,
  type ChatHistory,
  type GeneratedTitleEntry,
  type WorkflowContext,
  type WorkflowStep,
  type WorkflowStatus,
} from '@/types/models';

type StepsState = NonNullable<WorkflowContext['workflow']>['steps'];

export type WorkflowDeps = {
  store: IMemoryStore;
  translator: ITranslatorService;
  wechat: IWeChatService;
  formatter: IFormatterService;
  imageCache: ImageCache;
  broadcast?: (type: MessageType, payload: unknown) => void;
};

const STEP_ORDER: WorkflowStep[] = [
  'extracting',
  'preparing',
  'uploading',
  'formatting',
  'publishing',
  'complete',
];

export class WorkflowManager {
  constructor(private readonly deps: WorkflowDeps) { }

  private cloneHistoryEntry(entry: ChatHistory): ChatHistory {
    return {
      role: entry.role,
      parts: entry.parts.map((part) => ({ text: part.text })),
    };
  }

  private buildSelectedTitleHistory(
    history: ChatHistory[] | undefined,
    selectedTitle: string
  ): ChatHistory[] | undefined {
    if (!history?.length) return history;
    const seedMessage = history.find((entry) => entry.role === 'user');
    if (!seedMessage) return history;
    return [
      this.cloneHistoryEntry(seedMessage),
      { role: 'model', parts: [{ text: selectedTitle }] },
    ];
  }

  private buildDraftArticleWithTitle(
    article: NonNullable<NonNullable<WorkflowContext['wechatDraft']>['payload']['articles']>[number],
    title: string
  ) {
    return {
      ...article,
      title,
      digest: article.digest,
      content: article.content,
      thumb_media_id: article.thumb_media_id,
      content_source_url: article.content_source_url,
      need_open_comment: article.need_open_comment,
      only_fans_can_comment: article.only_fans_can_comment,
    } as any;
  }

  private async syncDraftTitle(tabId: number, title: string): Promise<boolean> {
    const ctx = this.deps.store.getContext(tabId);
    const draft = ctx?.wechatDraft;
    const draftId = draft?.media_id;
    const article = draft?.payload?.articles?.[0];
    if (!draft || !draftId || !article) return false;

    const updatedArticle = this.buildDraftArticleWithTitle(article, title);
    await this.deps.wechat.updateDraftTitle(draftId, 0, updatedArticle);
    this.deps.store.updateContext(tabId, {
      wechatDraft: {
        ...draft,
        payload: { ...draft.payload, articles: [updatedArticle] },
      },
    });
    return true;
  }

  private buildGeneratedTitles(
    ctx: WorkflowContext,
    nextTitle: string,
    source: GeneratedTitleEntry['source'],
    createdAt: string
  ): GeneratedTitleEntry[] {
    const existing = ctx.generatedTitles?.length
      ? [...ctx.generatedTitles]
      : (ctx.titleTask?.text ?? ctx.title)
        ? [{
          text: ctx.titleTask?.text ?? ctx.title ?? '',
          createdAt: ctx.titleTask?.updatedAt ?? ctx.capturedAt ?? createdAt,
          source: 'initial' as const,
        }]
        : [];

    return [...existing, { text: nextTitle, createdAt, source }];
  }

  getContext(tabId: number): WorkflowContext | undefined {
    return this.deps.store.getContext(tabId);
  }

  /**
   * Initialize context and run the workflow from preparing onward.
   */
  async start(
    tabId: number,
    payload: { sourceUrl: string; items: ArticleItem[]; title?: string; capturedAt?: string }
  ): Promise<WorkflowContext> {
    const baseWorkflow = this.createWorkflowState('extracting', 'done');
    const initial: Partial<WorkflowContext> = {
      sourceUrl: payload.sourceUrl,
      items: payload.items,
      title: payload.title,
      capturedAt: payload.capturedAt ?? new Date().toISOString(),
      counts: this.countItems(payload.items),
      workflow: { ...baseWorkflow, currentStep: 'preparing', status: 'running' },
    };
    this.deps.store.updateContext(tabId, initial);
    this.deps.imageCache.setFromItems(tabId, payload.items);
    this.broadcastContext(tabId);

    await this.runSequenceFrom(tabId, 'preparing');
    const ctx = this.deps.store.getContext(tabId)!;
    this.broadcastContext(tabId);
    return ctx;
  }

  /**
   * Retry the current step when status=error.
   */
  async retry(tabId: number): Promise<WorkflowContext | null> {
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx?.workflow) return null;
    const step = ctx.workflow.currentStep;
    this.deps.store.updateContext(tabId, {
      workflow: {
        ...ctx.workflow,
        status: 'running',
        currentStep: step,
        startedAt: new Date().toISOString(),
        completedAt: undefined,
        error: undefined,
      },
    });
    await this.runSequenceFrom(tabId, step);
    const updated = this.deps.store.getContext(tabId) ?? null;
    this.broadcastContext(tabId);
    return updated;
  }

  /**
   * Regenerate title using existing titleSession.history; does not change step.
   */
  async regenerateTitle(tabId: number): Promise<WorkflowContext | null> {
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx) return null;
    if (!ctx.titleSession?.history?.length) {
      this.deps.store.updateContext(tabId, {
        titleTask: {
          status: 'error',
          text: ctx.titleTask?.text ?? ctx.title ?? '',
          updatedAt: new Date().toISOString(),
          error: '需先完成标题生成后再重新生成标题',
        },
      });
      this.broadcastContext(tabId);
      return this.deps.store.getContext(tabId) ?? null;
    }

    this.deps.store.updateContext(tabId, {
      titleTask: {
        status: 'working',
        text: ctx.titleTask?.text ?? ctx.title ?? '',
        updatedAt: new Date().toISOString(),
      },
    });
    this.broadcastContext(tabId);

    try {
      const { title, history } = await this.deps.translator.regenerateTitle(ctx.titleSession.history, {
        sourceUrl: ctx.sourceUrl,
        fallbackTitle: ctx.title ?? '未命名',
      });
      const updatedAt = new Date().toISOString();
      const nextGeneratedTitles = this.buildGeneratedTitles(ctx, title, 'regenerated', updatedAt);
      this.deps.store.updateContext(tabId, {
        title,
        titleTask: {
          status: 'done',
          text: title,
          updatedAt,
        },
        generatedTitles: nextGeneratedTitles,
        activeGeneratedTitleIndex: nextGeneratedTitles.length - 1,
        titleSession: { ...ctx.titleSession, history },
      });
      this.broadcastContext(tabId);

      // 若已有草稿，尝试同步更新草稿标题
      if (ctx.wechatDraft?.media_id && ctx.wechatDraft?.payload?.articles?.length) {
        try {
          await this.syncDraftTitle(tabId, title);
        } catch (err) {
          globalThis.console?.error?.('[workflow] draft update failed', err);
          // 保持本地标题更新，但不改变草稿状态；错误将通过 broadcast 告知 UI
        }
      }
    } catch (err) {
      this.deps.store.updateContext(tabId, {
        titleTask: {
          status: 'error',
          text: ctx.titleTask?.text ?? '',
          updatedAt: new Date().toISOString(),
          error:
            err instanceof Error && err.message === 'title_history_missing'
              ? '需先完成标题生成后再重新生成标题'
              : err instanceof Error
                ? err.message
                : 'regenerate_failed',
        },
      });
    }
    this.broadcastContext(tabId);
    return this.deps.store.getContext(tabId) ?? null;
  }

  async selectGeneratedTitle(tabId: number, index: number): Promise<WorkflowContext | null> {
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx) return null;

    const generatedTitles = ctx.generatedTitles?.length
      ? ctx.generatedTitles
      : (ctx.titleTask?.text ?? ctx.title)
        ? [{
          text: ctx.titleTask?.text ?? ctx.title ?? '',
          createdAt: ctx.titleTask?.updatedAt ?? ctx.capturedAt ?? new Date().toISOString(),
          source: 'initial' as const,
        }]
        : [];
    const selected = generatedTitles[index];
    if (!selected) return null;

    const updatedAt = new Date().toISOString();
    this.deps.store.updateContext(tabId, {
      title: selected.text,
      titleTask: {
        status: 'done',
        text: selected.text,
        updatedAt,
      },
      activeGeneratedTitleIndex: index,
      titleSession: ctx.titleSession
        ? {
          ...ctx.titleSession,
          history: this.buildSelectedTitleHistory(ctx.titleSession.history, selected.text) ?? ctx.titleSession.history,
        }
        : undefined,
    });
    this.broadcastContext(tabId);

    const refreshedCtx = this.deps.store.getContext(tabId);
    if (refreshedCtx?.wechatDraft?.media_id && refreshedCtx?.wechatDraft?.payload?.articles?.length) {
      try {
        await this.syncDraftTitle(tabId, selected.text);
      } catch (err) {
        globalThis.console?.error?.('[workflow] draft title switch failed', err);
      }
    }

    this.broadcastContext(tabId);
    return this.deps.store.getContext(tabId) ?? null;
  }

  // ---------------- private helpers ----------------

  private async runSequenceFrom(tabId: number, step: WorkflowStep): Promise<void> {
    const startIndex = STEP_ORDER.indexOf(step);
    for (let i = startIndex; i < STEP_ORDER.length; i += 1) {
      const current = STEP_ORDER[i];
      const ok = await this.runStep(tabId, current);
      if (!ok) return; // stop on failure
    }
  }

  private async runStep(tabId: number, step: WorkflowStep): Promise<boolean> {
    switch (step) {
      case 'preparing':
        return this.runPreparing(tabId);
      case 'uploading':
        return this.runUploading(tabId);
      case 'formatting':
        return this.runFormatting(tabId);
      case 'publishing':
        return this.runPublishing(tabId);
      case 'complete':
        this.markStep(tabId, 'complete', 'done');
        this.setWorkflowStatus(tabId, 'success', 'complete');
        return true;
      case 'extracting':
      default:
        // extracting is already done when content arrives
        return true;
    }
  }

  private markStep(tabId: number, step: WorkflowStep, status: StepsState[WorkflowStep]['status'], error?: string) {
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx?.workflow) return;
    const steps = { ...ctx.workflow.steps, [step]: { status, updatedAt: new Date().toISOString(), error } };
    this.deps.store.updateContext(tabId, {
      workflow: { ...ctx.workflow, steps, currentStep: step, status: status === 'error' ? 'error' : ctx.workflow.status },
    });
  }

  private setWorkflowStatus(tabId: number, status: WorkflowStatus, currentStep: WorkflowStep) {
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx?.workflow) return;
    this.deps.store.updateContext(tabId, {
      workflow: {
        ...ctx.workflow,
        status,
        currentStep,
        completedAt: status === 'running' ? undefined : new Date().toISOString(),
      },
    });
  }

  private async runPreparing(tabId: number): Promise<boolean> {
    this.markStep(tabId, 'preparing', 'running');
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx) return false;

    try {
      const startedAt = new Date().toISOString();
      this.deps.store.updateContext(tabId, {
        translation: {
          status: 'working',
          text: ctx.translation?.text ?? '',
          updatedAt: startedAt,
        },
        titleTask: {
          status: 'working',
          text: ctx.titleTask?.text ?? ctx.title ?? '',
          updatedAt: startedAt,
        },
        workflow: ctx.workflow
          ? {
            ...ctx.workflow,
            currentStep: 'preparing',
            status: 'running',
            message: '正文整理与标题生成中…',
          }
          : undefined,
      });
      this.broadcastContext(tabId);

      const markdown = this.itemsToMarkdown(ctx.items, ctx.title);
      globalThis.console?.log?.('[workflow] === BEFORE TRANSLATION (first 2000 chars) ===\n', markdown.slice(0, 2000));
      const fallbackTitle = ctx.title ?? '未命名';
      const translationResult = await this.deps.translator.translateArticle({
        markdownContent: markdown,
        sourceUrl: ctx.sourceUrl,
        fallbackTitle,
      });
      const translatedText =
        typeof translationResult === 'string'
          ? translationResult
          : translationResult?.text ?? '';
      globalThis.console?.log?.('[workflow] === AFTER TRANSLATION (first 2000 chars) ===\n', translatedText.slice(0, 2000));

      const titleStartedAt = new Date().toISOString();
      const preparingCtx = this.deps.store.getContext(tabId);
      this.deps.store.updateContext(tabId, {
        translation: { status: 'done', text: translatedText, updatedAt: titleStartedAt },
        titleTask: {
          status: 'working',
          text: preparingCtx?.titleTask?.text ?? preparingCtx?.title ?? '',
          updatedAt: titleStartedAt,
        },
        workflow: preparingCtx?.workflow
          ? {
            ...preparingCtx.workflow,
            currentStep: 'preparing',
            status: 'running',
            message: '正文已整理，正在生成标题…',
          }
          : undefined,
      });
      this.broadcastContext(tabId);

      const { title, history } = await this.deps.translator.startTitleGeneration({
        articleText: translatedText,
        sourceUrl: ctx.sourceUrl,
        fallbackTitle,
      });
      const titleUpdatedAt = new Date().toISOString();
      this.deps.store.updateContext(tabId, {
        translation: { status: 'done', text: translatedText, updatedAt: new Date().toISOString() },
        titleTask: { status: 'done', text: title, updatedAt: titleUpdatedAt },
        generatedTitles: [{ text: title, createdAt: titleUpdatedAt, source: 'initial' }],
        activeGeneratedTitleIndex: 0,
        titleSession: { history, originalContentSample: translatedText.slice(0, 500) },
        title,
      });
      this.markStep(tabId, 'preparing', 'done');
      this.setWorkflowStatus(tabId, 'running', 'uploading');
      const updatedCtx = this.deps.store.getContext(tabId);
      if (updatedCtx?.workflow) {
        this.deps.store.updateContext(tabId, {
          workflow: {
            ...updatedCtx.workflow,
            message: '标题已生成，开始上传图片…',
          },
        });
      }
      this.broadcastContext(tabId);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'prepare_failed';
      globalThis.console?.error?.('[workflow] preparing failed', msg);
      this.markStep(tabId, 'preparing', 'error', msg);
      this.setWorkflowStatus(tabId, 'error', 'preparing');
      return false;
    }
  }

  private async runUploading(tabId: number): Promise<boolean> {
    this.markStep(tabId, 'uploading', 'running');
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx) return false;

    try {
      const uploads = await this.uploadImages(tabId);
      const uploadErrors = uploads.filter((img) => img.error);
      const hasCover = uploads.some((img) => img.uploadStrategy === 'permanent' && img.mediaId);

      if (uploadErrors.length) {
        const msg = `图片上传失败：${uploadErrors[0].error}`;
        this.deps.store.updateContext(tabId, { workflow: { ...ctx.workflow!, error: msg } });
        this.markStep(tabId, 'uploading', 'error', msg);
        this.setWorkflowStatus(tabId, 'error', 'uploading');
        this.broadcastContext(tabId);
        return false;
      }

      if (!hasCover) {
        const msg = '封面图未上传成功，缺少 thumb_media_id';
        this.deps.store.updateContext(tabId, { workflow: { ...ctx.workflow!, error: msg } });
        this.markStep(tabId, 'uploading', 'error', msg);
        this.setWorkflowStatus(tabId, 'error', 'uploading');
        this.broadcastContext(tabId);
        return false;
      }

      this.deps.store.updateContext(tabId, { wechatUploads: uploads, cachedImages: uploads });
      this.markStep(tabId, 'uploading', 'done');
      this.setWorkflowStatus(tabId, 'running', 'formatting');
      return true;
    } catch (err) {
      this.markStep(tabId, 'uploading', 'error', err instanceof Error ? err.message : 'upload_failed');
      this.setWorkflowStatus(tabId, 'error', 'uploading');
      return false;
    }
  }

  /**
   * Upload cover image as permanent material; other images via uploadImg.
   * Returns merged ImageAsset list with remoteUrl/mediaId/errors populated.
   */
  private async uploadImages(tabId: number) {
    const images = this.deps.imageCache.get(tabId);
    if (!images.length) return images;

    // assign strategy: first image as cover (permanent) unless already set; others buffer
    const sorted = [...images].sort((a, b) => a.sequence - b.sequence);
    sorted.forEach((img, idx) => {
      if (!img.uploadStrategy) {
        img.uploadStrategy = idx === 0 ? 'permanent' : 'buffer';
      }
    });

    const results: typeof images = [];
    for (const img of sorted) {
      try {
        const blob = await this.toBlob(img, tabId);
        const filename = this.deriveFilename(img.url, img.sequence);
        if (img.uploadStrategy === 'permanent') {
          const { mediaId, url } = await this.deps.wechat.uploadCoverImage(blob, filename);
          results.push({ ...img, mediaId, remoteUrl: url, uploadedAt: new Date().toISOString() });
        } else {
          const remoteUrl = await this.deps.wechat.uploadArticleImage(blob, filename);
          results.push({ ...img, remoteUrl, uploadedAt: new Date().toISOString() });
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'upload_failed';
        results.push({ ...img, error: msg });
      }
    }

    return this.deps.imageCache.mergeUploads(tabId, results);
  }

  private async toBlob(img: WorkflowContext['cachedImages'][number], tabId: number): Promise<Blob> {
    if (img.dataUrl) {
      return this.dataUrlToBlob(img.dataUrl, img.mimeType);
    }
    if (!img.url) throw new Error('missing_image_url');
    try {
      const resp = await fetch(img.url);
      if (!resp.ok) throw new Error(`fetch_image_failed_${resp.status}`);
      const buf = await resp.arrayBuffer();
      return new Blob([buf], { type: resp.headers.get('content-type') || img.mimeType || 'image/jpeg' });
    } catch (err) {
      // fallback: ask content script to capture
      try {
        const captured = await this.captureViaContentScript(tabId, img.url);
        if (captured?.dataUrl) {
          return this.dataUrlToBlob(captured.dataUrl, captured.mimeType);
        }
      } catch (fallbackErr) {
        const primary = err instanceof Error ? err : new Error(String(err));
        (primary as any).cause = fallbackErr;
        throw primary;
      }
      throw err;
    }
  }

  private dataUrlToBlob(dataUrl: string, mime?: string): Blob {
    const base64 = dataUrl.split(',')[1] || dataUrl;
    const bin = atob(base64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
    return new Blob([arr.buffer], { type: mime || dataUrl.split(';')[0].split(':')[1] || 'image/jpeg' });
  }

  private async captureViaContentScript(
    tabId: number,
    url: string
  ): Promise<{ dataUrl: string; mimeType?: string; sizeBytes?: number }> {
    return new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(
        tabId,
        { type: MessageType.CaptureImage, payload: { url } },
        (resp) => {
          const runtimeErr = chrome.runtime.lastError;
          if (runtimeErr) {
            reject(new Error(runtimeErr.message));
            return;
          }
          if (resp?.ok && resp.dataUrl) {
            resolve({ dataUrl: resp.dataUrl, mimeType: resp.mimeType, sizeBytes: resp.sizeBytes });
          } else {
            reject(new Error(resp?.error || 'capture_failed'));
          }
        }
      );
    });
  }

  private deriveFilename(url: string, sequence: number): string {
    try {
      const u = new URL(url);
      const name = u.pathname.split('/').filter(Boolean).pop();
      if (name) return name.split('?')[0];
    } catch (_) {
      /* ignore */
    }
    return `image-${sequence}.jpg`;
  }

  private normalizeUrl(src: string): string {
    if (!src) return src;
    try {
      const u = new URL(src);
      u.hash = '';
      return u.toString();
    } catch (_) {
      return src;
    }
  }

  private async runFormatting(tabId: number): Promise<boolean> {
    this.markStep(tabId, 'formatting', 'running');
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx?.translation) return false;

    try {
      const imagesMap = new Map<string, WorkflowContext['cachedImages'][number]>();
      (ctx.wechatUploads ?? ctx.cachedImages ?? []).forEach((img) => {
        imagesMap.set(this.normalizeUrl(img.url), img);
      });
      const formatted = this.deps.formatter.format(ctx.translation.text, imagesMap);
      this.deps.store.updateContext(tabId, {
        formatted: { ...formatted, updatedAt: new Date().toISOString() },
      });
      this.markStep(tabId, 'formatting', 'done');
      this.setWorkflowStatus(tabId, 'running', 'publishing');
      return true;
    } catch (err) {
      this.markStep(tabId, 'formatting', 'error', err instanceof Error ? err.message : 'format_failed');
      this.setWorkflowStatus(tabId, 'error', 'formatting');
      return false;
    }
  }

  private async runPublishing(tabId: number): Promise<boolean> {
    this.markStep(tabId, 'publishing', 'running');
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx?.formatted) return false;

    try {
      const cover = (ctx.wechatUploads ?? []).find((img) => img.uploadStrategy === 'permanent' && img.mediaId);
      if (!cover?.mediaId) {
        const errMsg = '缺少封面 thumb_media_id，无法创建草稿';
        this.markStep(tabId, 'publishing', 'error', errMsg);
        this.setWorkflowStatus(tabId, 'error', 'publishing');
        return false;
      }
      // Minimal viable payload; cover image/mediaId should be set before real call.
      const payload = {
        articles: [
          {
            title: ctx.title ?? '未命名',
            content: ctx.formatted.html,
            thumb_media_id: cover.mediaId,
          },
        ],
      };
      // If required data missing, skip actual API call to avoid hard failure.
      const draft = await this.deps.wechat.createDraft(payload);
      this.deps.store.updateContext(tabId, { wechatDraft: { media_id: draft.mediaId, payload } });
      this.markStep(tabId, 'publishing', 'done');
      this.setWorkflowStatus(tabId, 'success', 'complete');
      return true;
    } catch (err) {
      this.markStep(tabId, 'publishing', 'error', err instanceof Error ? err.message : 'publish_failed');
      this.setWorkflowStatus(tabId, 'error', 'publishing');
      return false;
    }
  }

  private itemsToMarkdown(items: ArticleItem[], titleToExclude?: string): string {
    return items
      .map((item) => {
        if (item.kind === 'heading') {
          if (titleToExclude && item.text.trim() === titleToExclude.trim()) return '';
          return `${'#'.repeat(item.level)} ${item.text}`;
        }
        if (item.kind === 'paragraph') return item.text;
        if (item.kind === 'image') {
          // 宣传图与名片图不参与正文翻译/排版；名片图只在文末区块渲染
          if ((item as any).isBusinessCard || (item as any).isSponsor) return '';
          return `![${item.alt ?? ''}](${item.url})`;
        }
        return '';
      })
      .join('\n\n');
  }

  private createWorkflowState(doneStep: WorkflowStep, status: StepsState[WorkflowStep]['status']) {
    const steps = STEP_ORDER.reduce((acc, s) => {
      acc[s] = { status: s === doneStep ? status : 'pending' };
      return acc;
    }, {} as StepsState);
    return {
      status: 'running' as WorkflowStatus,
      currentStep: doneStep,
      steps,
      startedAt: new Date().toISOString(),
    };
  }

  private countItems(items: ArticleItem[]) {
    return {
      paragraphs: items.filter((i) => i.kind === 'paragraph').length,
      images: items.filter((i) => i.kind === 'image').length,
      headings: items.filter((i) => i.kind === 'heading').length,
    };
  }

  private broadcastContext(tabId: number) {
    const ctx = this.deps.store.getContext(tabId);
    if (ctx && this.deps.broadcast) {
      this.deps.broadcast(MessageType.ContentUpdated, { payload: ctx });
    }
  }
}
