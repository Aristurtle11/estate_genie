/* global console */

import type { SettingsRepository } from '@/background/repositories/settings_repository';
import type { IMemoryStore } from '@/background/repositories/memory_store';
import type { WorkflowManager } from '@/background/services/workflow_manager';
import type { ImageCache } from '@/background/services/image_cache';
import type { ArticleItem } from '@/types/models';

import { MessageType, type AnyMessage } from '@/types/messages';

type HandlerContext = {
  sender: chrome.runtime.MessageSender;
  deps: ControllerDeps;
};

type Handler = (payload: unknown, ctx: HandlerContext) => unknown | Promise<unknown>;

export type ControllerDeps = {
  settingsRepo: SettingsRepository;
  store: IMemoryStore;
  workflow: WorkflowManager;
  imageCache: Pick<ImageCache, 'get'> & { setFromItems?: (tabId: number, items: ArticleItem[]) => unknown };
};

export type Controller = {
  handleMessage: (msg: AnyMessage, sender: chrome.runtime.MessageSender) => Promise<unknown>;
  registerPort: (port: chrome.runtime.Port) => void;
  broadcast: (type: MessageType, payload: unknown) => void;
};

export function createController(deps: ControllerDeps): Controller {
  const ports = new Set<chrome.runtime.Port>();
  const DEBUG = true;
  const log = (...args: unknown[]) => {
    if (DEBUG && typeof console !== 'undefined') console.log(...args);
  };

  const resolveTabId = async (hint?: number, senderId?: number) => {
    if (hint) return hint;
    if (senderId) return senderId;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id;
  };

  const broadcast = (type: MessageType, payload: unknown) => {
    ports.forEach((port) => {
      try {
        port.postMessage({ type, payload });
        log('[bg] broadcast', type);
      } catch (err) {
        // Swallow "Receiving end does not exist" and similar noise.
        void err;
      }
    });
  };

  const handlers: Partial<Record<MessageType, Handler>> = {
    [MessageType.GetSettings]: async (_payload, { deps: { settingsRepo } }) => {
      const settings = await settingsRepo.load();
      return { settings: settingsRepo.maskSecrets(settings) };
    },
    [MessageType.SaveSettings]: async (payload, { deps: { settingsRepo } }) => {
      await settingsRepo.save(payload as Record<string, unknown>);
      return { ok: true };
    },
    [MessageType.RefreshWeChatToken]: async (payload, { deps: { settingsRepo } }) => {
      const force = (payload as { forceRefresh?: boolean } | undefined)?.forceRefresh;
      const token = await settingsRepo.refreshAccessToken(force);
      if (token) {
        broadcast(MessageType.SettingsUpdated, { settings: settingsRepo.maskSecrets(await settingsRepo.load()) });
        return { ok: true, accessToken: token };
      }
      return { ok: false, error: 'token_unavailable' };
    },
    [MessageType.ContentCaptured]: async (payload, { sender, deps }) => {
      const tabId = await resolveTabId(undefined, sender.tab?.id);
      if (!tabId) return { ok: false, error: 'tab_missing' };
      const p = payload as { sourceUrl: string; items: ArticleItem[]; capturedAt: string; title?: string };
      log('[bg] content-captured', { tabId, items: p.items.length, title: p.title });

      // 始终清除旧的 context，确保新页面的数据完全替换旧页面的数据
      // 这样可以避免旧的 translation、formatted 等字段残留
      deps.store.clearContext(tabId);

      deps.store.updateContext(tabId, {
        sourceUrl: p.sourceUrl,
        items: p.items,
        counts: {
          paragraphs: p.items.filter((i) => i.kind === 'paragraph').length,
          images: p.items.filter((i) => i.kind === 'image').length,
          headings: p.items.filter((i) => i.kind === 'heading').length,
        },
        capturedAt: p.capturedAt,
        title: p.title,
        workflow: {
          status: 'idle',
          currentStep: 'extracting',
          steps: {
            extracting: { status: 'done' },
            preparing: { status: 'pending' },
            uploading: { status: 'pending' },
            formatting: { status: 'pending' },
            publishing: { status: 'pending' },
            complete: { status: 'pending' },
            unknown: { status: 'pending' },
          },
        },
      });
      // 缓存图片顺序
      if (deps.imageCache && typeof deps.imageCache.setFromItems === 'function') {
        deps.imageCache.setFromItems(tabId, p.items as ArticleItem[]);
      }
      const ctx = deps.store.getContext(tabId);
      if (ctx) broadcast(MessageType.ContentUpdated, { payload: ctx });
      return { ok: true };
    },
    [MessageType.RunExtraction]: async (payload, { sender, deps }) => {
      const tabId = await resolveTabId(
        (payload as { tabId?: number } | undefined)?.tabId,
        sender.tab?.id
      );
      if (!tabId) return { ok: false, error: 'tab_missing' };

      // 始终重新从内容脚本提取内容，确保使用当前页面的最新数据
      // 不要依赖缓存的 items，因为用户可能已经导航到新页面
      const resp = await chrome.tabs.sendMessage(tabId, { type: MessageType.RunExtraction });
      if (!resp?.ok) return resp ?? { ok: false, error: 'no_response' };

      const latest = deps.store.getContext(tabId);
      if (latest && latest.items.length > 0) {
        await deps.workflow.start(tabId, {
          sourceUrl: latest.sourceUrl,
          items: latest.items,
          capturedAt: latest.capturedAt ?? new Date().toISOString(),
          title: latest.title,
        });
        const updated = deps.store.getContext(tabId);
        if (updated) broadcast(MessageType.ContentUpdated, { payload: updated });
        return { ok: true };
      }
      return { ok: false, error: 'no_items' };
    },
    [MessageType.GetContent]: async (payload, { sender, deps }) => {
      // 优先从 payload 获取 tabId，因为 popup 的 sender.tab 是 undefined
      const tabId = await resolveTabId(
        (payload as { tabId?: number } | undefined)?.tabId,
        sender.tab?.id
      );
      const ctx = tabId ? deps.store.getContext(tabId) : undefined;
      return { payload: ctx ?? null };
    },
    [MessageType.RequestState]: async (payload, { sender, deps }) => {
      const tabId = await resolveTabId(
        (payload as { tabId?: number } | undefined)?.tabId,
        sender.tab?.id
      );
      const ctx = tabId ? deps.store.getContext(tabId) : undefined;
      if (ctx) broadcast(MessageType.ContentUpdated, { payload: ctx });
      return { ok: true };
    },
    [MessageType.GetImages]: async (payload, { sender, deps }) => {
      const tabId = sender.tab?.id;
      const req = payload as { sourceUrl: string };
      if (!tabId) return { images: [], error: 'tab_missing' };
      const images = deps.imageCache.get(tabId) as unknown[];
      const ctx = deps.store.getContext(tabId);
      if (ctx && ctx.sourceUrl === req.sourceUrl) {
        return { images };
      }
      return { images: [], error: 'not_found' };
    },
    [MessageType.GetHistory]: async () => {
      return { ok: false, error: 'not_implemented' };
    },
    [MessageType.ClearHistory]: async () => {
      return { ok: false, error: 'not_implemented' };
    },
    [MessageType.DownloadFormatted]: async (payload, { sender, deps }) => {
      const tabId = sender.tab?.id;
      const ctx = tabId ? deps.store.getContext(tabId) : undefined;
      if (!ctx?.formatted) return { ok: false, error: 'not_formatted' };
      void payload; // placeholder: actual download handled in UI later
      return { ok: true };
    },
    [MessageType.ExportEntry]: async (payload, { sender, deps }) => {
      const tabId = sender.tab?.id;
      const ctx = tabId ? deps.store.getContext(tabId) : undefined;
      if (!ctx) return { ok: false, error: 'not_found' };
      void payload; // placeholder for export implementation
      return { ok: true };
    },
    [MessageType.OpenPopup]: async (_payload, { sender, deps }) => {
      const tabId = sender.tab?.id;
      const ctx = tabId ? deps.store.getContext(tabId) : undefined;
      if (ctx) broadcast(MessageType.ContentUpdated, { payload: ctx });
      return { ok: true };
    },
    [MessageType.RetryWorkflow]: async (payload, { sender, deps }) => {
      const tabId = (payload as { tabId?: number } | undefined)?.tabId ?? sender.tab?.id;
      if (!tabId) return { ok: false, error: 'tab_missing' };
      await deps.workflow.retry(tabId);
      return { ok: true };
    },
    [MessageType.RegenerateTitle]: async (payload, { sender, deps }) => {
      const tabId = (payload as { tabId?: number } | undefined)?.tabId ?? sender.tab?.id;
      if (!tabId) return { ok: false, error: 'tab_missing' };
      await deps.workflow.regenerateTitle(tabId);
      const ctx = deps.store.getContext(tabId);
      if (ctx) broadcast(MessageType.ContentUpdated, { payload: ctx });
      return { ok: true };
    },
    [MessageType.SelectGeneratedTitle]: async (payload, { sender, deps }) => {
      const req = payload as { tabId?: number; index: number };
      const tabId = req.tabId ?? sender.tab?.id;
      if (!tabId) return { ok: false, error: 'tab_missing' };
      const updated = await deps.workflow.selectGeneratedTitle(tabId, req.index);
      if (!updated) return { ok: false, error: 'title_not_found' };
      const ctx = deps.store.getContext(tabId);
      if (ctx) broadcast(MessageType.ContentUpdated, { payload: ctx });
      return { ok: true };
    },
  };

  const handleMessage = async (
    msg: AnyMessage,
    sender: chrome.runtime.MessageSender
  ): Promise<unknown> => {
    const handler = handlers[msg.type];
    log('[bg] handle', msg.type, 'from tab', sender.tab?.id);
    if (!handler) {
      return { ok: false, error: 'unsupported' };
    }
    return handler(msg.payload, { sender, deps });
  };

  const registerPort = (port: chrome.runtime.Port) => {
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
  };

  return { handleMessage, registerPort, broadcast };
}
