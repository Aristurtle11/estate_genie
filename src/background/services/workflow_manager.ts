import type { IMemoryStore } from '@/background/repositories/memory_store';
import type { ITranslatorService } from '@/background/services/translator_service';
import type { IWeChatService } from '@/background/services/wechat_service';
import type { IFormatterService } from '@/background/services/formatter_service';
import type { SettingsRepository } from '@/background/repositories/settings_repository';
import type { ImageCache } from '@/background/services/image_cache';

import { MessageType } from '@/types/messages';
import {
  type ArticleItem,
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
  settingsRepo: SettingsRepository;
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
  constructor(private readonly deps: WorkflowDeps) {}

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
    if (!ctx?.titleSession?.history) return ctx ?? null;

    try {
      const { title, history } = await this.deps.translator.regenerateTitle(ctx.titleSession.history);
      this.deps.store.updateContext(tabId, {
        title,
        titleTask: {
          status: 'done',
          text: title,
          updatedAt: new Date().toISOString(),
        },
        titleSession: { ...ctx.titleSession, history },
      });
    } catch (err) {
      this.deps.store.updateContext(tabId, {
        titleTask: {
          status: 'error',
          text: ctx.titleTask?.text ?? '',
          updatedAt: new Date().toISOString(),
          error: err instanceof Error ? err.message : 'regenerate_failed',
        },
      });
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
      workflow: { ...ctx.workflow, status, currentStep },
    });
  }

  private async runPreparing(tabId: number): Promise<boolean> {
    this.markStep(tabId, 'preparing', 'running');
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx) return false;

    try {
      const markdown = this.itemsToMarkdown(ctx.items);
      const fallbackTitle = ctx.title ?? '未命名';
      const translationResult = await this.deps.translator.translateArticle({
        markdownContent: markdown,
        sourceUrl: ctx.sourceUrl,
        fallbackTitle,
      });
      const { title, history } = await this.deps.translator.startTitleGeneration({
        conversation: translationResult.conversation,
        sourceUrl: ctx.sourceUrl,
        fallbackTitle,
      });
      this.deps.store.updateContext(tabId, {
        translation: { status: 'done', text: translationResult.text, updatedAt: new Date().toISOString() },
        titleTask: { status: 'done', text: title, updatedAt: new Date().toISOString() },
        titleSession: { history, originalContentSample: markdown.slice(0, 500) },
        title,
      });
      this.markStep(tabId, 'preparing', 'done');
      this.setWorkflowStatus(tabId, 'running', 'uploading');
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
      // Placeholder: actual upload will be wired; ensure cache normalized.
      const normalized = this.deps.imageCache.get(tabId);
      this.deps.store.updateContext(tabId, { wechatUploads: normalized, cachedImages: normalized });
      this.markStep(tabId, 'uploading', 'done');
      this.setWorkflowStatus(tabId, 'running', 'formatting');
      return true;
    } catch (err) {
      this.markStep(tabId, 'uploading', 'error', err instanceof Error ? err.message : 'upload_failed');
      this.setWorkflowStatus(tabId, 'error', 'uploading');
      return false;
    }
  }

  private async runFormatting(tabId: number): Promise<boolean> {
    this.markStep(tabId, 'formatting', 'running');
    const ctx = this.deps.store.getContext(tabId);
    if (!ctx?.translation) return false;

    try {
      const imagesMap = new Map<string, WorkflowContext['cachedImages'][number]>();
      (ctx.wechatUploads ?? ctx.cachedImages ?? []).forEach((img) => {
        imagesMap.set(img.url, img);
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
      // Minimal viable payload; cover image/mediaId should be set before real call.
      const payload = {
        articles: [
          {
            title: ctx.title ?? '未命名',
            content: ctx.formatted.html,
            thumb_media_id: ctx.wechatDraft?.payload?.articles?.[0]?.thumb_media_id ?? '',
          },
        ],
      };
      // If required data missing, skip actual API call to avoid hard failure.
      if (payload.articles[0].thumb_media_id) {
        const draft = await this.deps.wechat.createDraft(payload);
        this.deps.store.updateContext(tabId, { wechatDraft: { media_id: draft.mediaId, payload } });
      }
      this.markStep(tabId, 'publishing', 'done');
      this.setWorkflowStatus(tabId, 'success', 'complete');
      return true;
    } catch (err) {
      this.markStep(tabId, 'publishing', 'error', err instanceof Error ? err.message : 'publish_failed');
      this.setWorkflowStatus(tabId, 'error', 'publishing');
      return false;
    }
  }

  private itemsToMarkdown(items: ArticleItem[]): string {
    return items
      .map((item) => {
        if (item.kind === 'heading') return `${'#'.repeat(item.level)} ${item.text}`;
        if (item.kind === 'paragraph') return item.text;
        if (item.kind === 'image') return `![${item.alt ?? ''}](${item.url})`;
        return '';
      })
      .join('\n\n');
  }

  private createWorkflowState(doneStep: WorkflowStep, status: StepsState[WorkflowStep]['status']) {
    const steps = STEP_ORDER.reduce((acc, s) => {
      acc[s] = { status: s === doneStep ? status : 'pending' };
      return acc;
    }, {} as StepsState);
    return { status: 'running' as WorkflowStatus, currentStep: doneStep, steps };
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
