// Message protocol definitions for wash-articles extension.
// Strings follow existing JS message names to maintain compatibility.

import { AppSettings, HistoryEntry, ImageAsset, WorkflowContext } from './models';

export enum MessageType {
  ContentCaptured = 'wash-articles/content',
  CaptureImage = 'wash-articles/capture-image',
  RunExtraction = 'wash-articles/run-extraction',
  GetContent = 'wash-articles/get-content',
  GetImages = 'wash-articles/get-images',
  GetSettings = 'wash-articles/get-settings',
  RefreshWeChatToken = 'wash-articles/wechat-refresh-token',
  GetHistory = 'wash-articles/get-history',
  ClearHistory = 'wash-articles/clear-history',
  DownloadFormatted = 'wash-articles/download-formatted',
  ExportEntry = 'wash-articles/export-entry',
  SaveSettings = 'wash-articles/save-settings',
  OpenPopup = 'wash-articles/open-popup',
  RequestState = 'wash-articles/request-state',
  RetryWorkflow = 'wash-articles/retry-workflow',
  RegenerateTitle = 'wash-articles/regenerate-title',
  SelectGeneratedTitle = 'wash-articles/select-generated-title',
  ContentUpdated = 'wash-articles/content-updated',
  HistoryUpdated = 'wash-articles/history-updated',
  SettingsUpdated = 'wash-articles/settings-updated',
  ImagesCached = 'wash-articles/images-cached',
  TranslationUpdated = 'wash-articles/translation-updated',
  FormattedUpdated = 'wash-articles/formatted-updated',
}

// Request/response contracts per message type.
export interface MessageMap {
  [MessageType.ContentCaptured]: {
    request: { sourceUrl: string; items: WorkflowContext['items']; capturedAt: string; title?: string };
    response: { ok: boolean; error?: string };
  };
  [MessageType.CaptureImage]: {
    request: { url: string };
    response: { ok: boolean; dataUrl?: string; mimeType?: string; sizeBytes?: number; error?: string };
  };
  [MessageType.RunExtraction]: {
    request: { tabId?: number } | undefined;
    response:
      | { ok: true; sourceUrl: string; capturedAt: string; title?: string }
      | { ok: false; error: string };
  };
  [MessageType.GetContent]: {
    request: { tabId?: number } | undefined;
    response: { payload: WorkflowContext | null };
  };
  [MessageType.GetImages]: {
    request: { sourceUrl: string };
    response: { images: ImageAsset[]; error?: string };
  };
  [MessageType.GetSettings]: {
    request: undefined;
    response: { settings: unknown }; // concrete SanitizedSettings resides in models
  };
  [MessageType.SaveSettings]: {
    request: Partial<AppSettings>;
    response: { ok: boolean; error?: string };
  };
  [MessageType.RefreshWeChatToken]: {
    request: { forceRefresh?: boolean } | undefined;
    response: { ok: boolean; accessToken?: string; expiresAt?: string; error?: string; errorCode?: number };
  };
  [MessageType.RetryWorkflow]: {
    request: { tabId?: number } | undefined;
    response: { ok: boolean; error?: string };
  };
  [MessageType.RegenerateTitle]: {
    request: { tabId?: number } | undefined;
    response: { ok: boolean; error?: string };
  };
  [MessageType.SelectGeneratedTitle]: {
    request: { tabId?: number; index: number };
    response: { ok: boolean; error?: string };
  };
  [MessageType.GetHistory]: {
    request: undefined;
    response: { history: HistoryEntry[] };
  };
  [MessageType.ClearHistory]: {
    request: undefined;
    response: { ok: true };
  };
  [MessageType.DownloadFormatted]: {
    request: { sourceUrl: string; format: 'markdown' | 'html' };
    response: { ok: boolean; error?: string };
  };
  [MessageType.ExportEntry]: {
    request: { sourceUrl: string; format?: 'json' | 'markdown' };
    response: { ok: boolean; error?: string };
  };
  [MessageType.OpenPopup]: {
    request: WorkflowContext;
    response: { ok: boolean; error?: string };
  };
  [MessageType.RequestState]: {
    request: { tabId?: number } | undefined;
    response: { ok: boolean; error?: string };
  };
  [MessageType.ContentUpdated]: {
    request: { payload: WorkflowContext };
    response: void;
  };
  [MessageType.HistoryUpdated]: {
    request: { history: HistoryEntry[] };
    response: void;
  };
  [MessageType.SettingsUpdated]: {
    request: { settings: unknown };
    response: void;
  };
  [MessageType.ImagesCached]: {
    request: { payload: { sourceUrl: string; images: ImageAsset[] } };
    response: void;
  };
  [MessageType.TranslationUpdated]: {
    request: {
      payload: {
        sourceUrl: string;
        translation?: WorkflowContext['translation'];
        titleTask?: WorkflowContext['titleTask'];
        formatted?: WorkflowContext['formatted'];
        workflow?: WorkflowContext['workflow'];
        wechatDraft?: WorkflowContext['wechatDraft'];
        wechatUploads?: WorkflowContext['wechatUploads'];
      };
    };
    response: void;
  };
  [MessageType.FormattedUpdated]: {
    request: { payload: { sourceUrl: string; formatted: WorkflowContext['formatted'] } };
    response: void;
  };
}

export type AnyMessage = {
  type: MessageType;
  payload?: unknown;
};

// ---------- Lightweight runtime guards (can be replaced with zod later) ----------
export type MessagePayload<T extends MessageType> = MessageMap[T]['request'];
export type MessageResponse<T extends MessageType> = MessageMap[T]['response'];

type Validator = (payload: unknown) => boolean;

const hasKeys =
  (keys: string[]): Validator =>
  (value: unknown) =>
    typeof value === 'object' &&
    value !== null &&
    keys.every((k) => Object.prototype.hasOwnProperty.call(value, k));

const validators: Partial<Record<MessageType, Validator>> = {
  [MessageType.ContentCaptured]: (p) => {
    if (typeof p !== 'object' || p === null) return false;
    const v = p as Record<string, unknown>;
    return typeof v.sourceUrl === 'string' && Array.isArray(v.items) && typeof v.capturedAt === 'string';
  },
  [MessageType.CaptureImage]: hasKeys(['url']),
  [MessageType.GetImages]: hasKeys(['sourceUrl']),
  [MessageType.SaveSettings]: (p) => typeof p === 'object' && p !== null,
  [MessageType.DownloadFormatted]: (p) => {
    if (typeof p !== 'object' || p === null) return false;
    const v = p as Record<string, unknown>;
    return (
      typeof v.sourceUrl === 'string' &&
      (v.format === 'markdown' || v.format === 'html')
    );
  },
  [MessageType.ExportEntry]: (p) => {
    if (typeof p !== 'object' || p === null) return false;
    const v = p as Record<string, unknown>;
    return typeof v.sourceUrl === 'string';
  },
  [MessageType.SelectGeneratedTitle]: (p) => {
    if (typeof p !== 'object' || p === null) return false;
    const v = p as Record<string, unknown>;
    return typeof v.index === 'number';
  },
};

export function validateMessage(msg: AnyMessage): { ok: true } | { ok: false; error: string } {
  if (!Object.values(MessageType).includes(msg.type)) {
    return { ok: false, error: 'unknown message type' };
  }
  const validator = validators[msg.type];
  if (!validator) return { ok: true };
  return validator(msg.payload) ? { ok: true } : { ok: false, error: 'invalid payload' };
}
