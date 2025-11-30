# Interface Specifications & Workflow Design

This document defines the TypeScript interfaces for the Service Layer and the Repository Layer, as well as the detailed state machine for the Extension Workflow. It reflects the refined requirements for multi-turn title generation and optimized WeChat image uploading.

> **Implementation Note:**
> 实现以下服务接口时，开发者和 AI **必须**严格参考外部 API 文档，以确保具体的 API 调用方式、请求/响应结构和错误处理完全符合要求：
> *   **Gemini API**: `chrome_extension_refact/docs/gemini_api/gemini_api_usage.md` (请查阅“多轮对话 (Chat)”和“Streaming responses”部分，以及 `GenerationConfig` 的详细说明，这对于 `ITranslatorService` 的实现至关重要。)
> *   **微信公众号 API**: `chrome_extension_refact/docs/wechat_official/` (请参考此目录下所有相关文档，特别是 `wechat_official_image-text_upload.md` 和 `wechat_official_permanent_pic_upload.md` 对图片上传接口的区分，以及 `wechat_official_draft_add.md` 中草稿创建的详细请求体结构。)

## 0. 消息与 IPC 协议总览

消息通道按上下文划分：
- `chrome.runtime.sendMessage`：点对点请求/响应。
- `chrome.runtime.onConnect` + Port（名称 `wash-articles`）：后台主动广播最新状态。
- 特殊：后台 → 内容脚本的兜底图片抓取（`wash-articles/capture-image`），当前上传流程未启用该回退，协议保留以备后续需要。

所有消息都应在 TS 中建模到 `src/types/messages.ts`，并由控制器层统一分发和校验。

### 0.1 消息类型（现有 JS 行为对齐）

**内容脚本 → 后台**
- `wash-articles/content`  
  - payload: `{ sourceUrl: string; items: ArticleItem[]; capturedAt: string; title?: string }`  
  - 作用：提交提取的正文与图片。

- `wash-articles/capture-image` *（由后台调用，内容脚本响应）*  
  - payload: `{ url: string }`  
  - response: `{ ok: boolean; dataUrl?: string; mimeType?: string; sizeBytes?: number; error?: string }`

- `wash-articles/run-extraction` *（后台→内容脚本触发重新提取）*  
  - response 与 `content` 相同 `{ ok: true, sourceUrl, capturedAt, title }` 或 `{ ok: false, error }`

**后台 → 内容脚本**
- `wash-articles/capture-image`（协议保留，当前上传流程未调用）
- `wash-articles/run-extraction`（见上）

**Popup / Options / 其他前端视图 → 后台**
- `wash-articles/get-content` → `{ payload: WorkflowContext | null }`
- `wash-articles/get-images` → `{ sourceUrl: string }` ⇒ `{ images: ImageAsset[]; error?: string }`
- `wash-articles/get-settings` → `{ settings: SanitizedSettings }`
- `wash-articles/wechat-refresh-token` → `{ payload?: { forceRefresh?: boolean } }` ⇒ `{ ok: boolean; accessToken?: string; expiresAt?: string; error?: string; errorCode?: number }`
- `wash-articles/download-formatted` → `{ payload: { sourceUrl: string; format: "markdown" | "html" } }` ⇒ `{ ok: boolean; error?: string }`
- `wash-articles/export-entry` → `{ payload: { sourceUrl: string; format?: "json" | "markdown" } }` ⇒ `{ ok: boolean; error?: string }`
- `wash-articles/open-popup` → `{ payload: WorkflowContext }`（用于在当前 tab 打开 popup，并同步缓存）
- `wash-articles/request-state`（Port 信道内）→ 后台立即通过 Port 推送最新状态。

> 历史功能（`get-history` / `clear-history` 及 HistoryEntry 存储）暂不在本版本实现，保留协议位置，未来需要时再落地。
> 当前后台对这两个消息会返回 `not_implemented`，请勿在前端调用。

**后台 → Popup/Options（Port 广播或 sendMessage）**
- `wash-articles/content-updated` → `{ payload: WorkflowContext }`
- `wash-articles/history-updated` → `{ history: HistoryEntry[] }`
- `wash-articles/settings-updated` → `{ settings: SanitizedSettings }`
- `wash-articles/images-cached` → `{ payload: { sourceUrl: string; images: ImageAsset[] } }`
- `wash-articles/translation-updated` → `{ payload: { sourceUrl: string; translation; titleTask; formatted; workflow; wechatDraft; wechatUploads } }`
- `wash-articles/formatted-updated` → `{ payload: { sourceUrl: string; formatted } }`

### 0.2 错误与兼容性
- 所有响应允许 `{ error?: string }`；错误码对齐 WeChat `errcode` 或 HTTP status。
- Port 广播不要求 ack，但控制器需捕获 `chrome.runtime.lastError` 并降噪 “Receiving end does not exist”。
- 消息体必须可序列化；Map/Set 在传输前需转为数组/对象。

### 0.3 序列化的模型引用
- `ArticleItem` / `ImageAsset` / `WorkflowContext` / `HistoryEntry` / `SanitizedSettings` 均引用 `DATA_MODELS.md` 的定义。
- `SanitizedSettings`：`wechatHasCredentials`、`wechatConfigured`、`wechatMaskedToken`、`wechatTokenExpiresAt`、`wechatUpdatedAt`、`wechatDefaultAuthor`、`wechatOriginUrl`、`geminiConfigured`、`geminiUpdatedAt`。

---

## 控制器注册表与消息枚举（新增）

统一在 `src/types/messages.ts` 定义：
- `export enum MessageType { ... }` 或字符串字面量联合，覆盖上文 0.1 所有消息类型。
- `export interface MessageMap { [MessageType.X]: { request: PayloadType; response: ResponseType } }`
- `export type AnyMessage = { type: MessageType; payload?: unknown };`

在后台控制器层：
- 建立 `handlers: Record<MessageType, (payload, ctx) => Promise<Response>>`，集中注册；未知 type 直接返回错误。
- 对每个 handler 入口做 payload 校验（可用 zod 或自定义守卫）并在文档中对齐 0.1 列出的结构。
- Port 广播消息也复用 MessageType（如 `TRANSLATION_UPDATED`），保持字符串一致。

约束：
- 新增/修改消息时，必须同步更新 `MessageType`、`MessageMap`、控制器注册表，以及本文件 0.1 列表。
- 单元测试应基于注册表覆盖：合法/非法 payload、未注册 type、错误传播。

### 旧字符串 → 枚举值映射（迁移指南）
- Content 推送：`"wash-articles/content"` → `MessageType.ContentCaptured`
- 获取缓存内容：`"wash-articles/get-content"` → `MessageType.GetContent`
- 请求图片缓存：`"wash-articles/get-images"` → `MessageType.GetImages`
- 获取/清空历史：`"wash-articles/get-history"` → `MessageType.GetHistory`；`"wash-articles/clear-history"` → `MessageType.ClearHistory`
- 导出/下载：`"wash-articles/export-entry"` → `MessageType.ExportEntry`；`"wash-articles/download-formatted"` → `MessageType.DownloadFormatted`
- 设置相关：`"wash-articles/get-settings"` → `MessageType.GetSettings`；`"wash-articles/settings-updated"` → `MessageType.SettingsUpdated`
- Token 刷新：`"wash-articles/wechat-refresh-token"` → `MessageType.RefreshWeChatToken`
- 状态同步广播：`"wash-articles/content-updated"` → `MessageType.ContentUpdated`；`"wash-articles/translation-updated"` → `MessageType.TranslationUpdated`；`"wash-articles/formatted-updated"` → `MessageType.FormattedUpdated`；`"wash-articles/images-cached"` → `MessageType.ImagesCached`；`"wash-articles/history-updated"` → `MessageType.HistoryUpdated`
- 内容脚本指令：`"wash-articles/run-extraction"` → `MessageType.RunExtraction`；`"wash-articles/capture-image"` → `MessageType.CaptureImage`

迁移策略：
- 第一阶段：定义枚举值沿用旧字符串（低风险）；所有发送/接收端改用枚举引用。
- 如需更名，先在枚举中保留旧字符串值，完成全局替换后再考虑新命名，确保双方一致。

## 1. Service Layer Interfaces

These interfaces define the "Business Logic" contracts. Implementations will reside in `src/background/services/`.

### 1.1. Translator Service (Gemini)

Handles interaction with the Gemini API. Supports distinct flows for article translation (single-shot) and title generation (multi-turn chat).

```typescript
import { GenerationConfig, ChatHistory } from '@/types/models';

export interface ITranslatorService {
  /**
   * Translates the article content from English to Chinese.
   * This is a single-turn request.
   */
  translateArticle(
    markdownContent: string, 
    config?: GenerationConfig
  ): Promise<string>;

  /**
   * Starts a new chat session to generate a title based on the ORIGINAL English content.
   * Returns the first title candidate and the chat history for context.
   */
  startTitleGeneration(
    originalContent: string,
    config?: GenerationConfig
  ): Promise<{ title: string; history: ChatHistory[] }>;

  /**
   * Continues the existing chat session to generate a NEW title.
   * Used when the user clicks "Regenerate Title".
   */
  regenerateTitle(
    currentHistory: ChatHistory[],
    config?: GenerationConfig
  ): Promise<{ title: string; history: ChatHistory[] }>;
}
```

### 1.2. WeChat Service

Handles interaction with the WeChat Official Account API. Optimized to distinguish between permanent materials (covers) and article images (buffers).

```typescript
import { WeChatDraftPayload } from '@/types/models';

export interface IWeChatService {
  /**
   * Uploads an image as a "Permanent Material" (add_material).
   * REQUIRED for the Cover Image (thumb_media_id).
   * Consumes the 100,000 material quota.
   */
  uploadCoverImage(
    blob: Blob, 
    filename: string
  ): Promise<{ mediaId: string; url: string }>;

  /**
   * Uploads an image as an "Article Image" (uploadImg).
   * Used for all images INSIDE the article body.
   * Does NOT consume material quota. Returns only a URL.
   */
  uploadArticleImage(
    blob: Blob, 
    filename: string
  ): Promise<string>; // Returns URL

  /**
   * Creates a draft in the WeChat backend (draft_add).
   */
  createDraft(
    payload: WeChatDraftPayload
  ): Promise<{ mediaId: string }>;

  /**
   * Updates an existing draft (draft_update), e.g., when regenerating title.
   * `index` defaults to 0 for single-article drafts.
   */
  updateDraftTitle(
    mediaId: string,
    index: number,
    article: Pick<WeChatArticlePayload, "title" | "digest" | "content" | "thumb_media_id" | "content_source_url" | "need_open_comment" | "only_fans_can_comment">
  ): Promise<void>;
}
```

#### 1.2.a 上传策略与旧实现差异（新增）

- **封面图**：使用 `add_material`（永久素材，计入配额），返回 `media_id`；对应字段 `thumb_media_id`。
- **正文图**：使用 `uploadImg`（图文消息内图片，不占配额），返回可直接外链的 `url`。
- **legacy 行为**：现有 JS 版本统一走 `add_material`。重构需：
  - 在解析图片时标记 `uploadStrategy`（首图或配置项作为封面 -> `permanent`；其余 -> `buffer`）。
  - 当前版本不做接口回退：`uploadImg` 失败会直接报错中断，提示用户检查网络/配置，而不是改用 `add_material` 补传。
- **排序与选择**：默认第一张有效图片为封面候选；若用户设置了 `wechatThumbMediaId`，优先使用设置值。

#### 1.2.b Access Token 获取与刷新（stable_token）

- 使用稳定版 token 接口 `cgi-bin/stable_token`（见 `wechat_official_token_fetch.md`）。
- 存储：`wechatAccessToken`、`wechatTokenExpiresAt`。
- 刷新策略：
  - **首次运行自动获取**：启动或检测到无 token 时立即请求 stable_token 并写入存储。
  - **有效期内不重复获取**：命中缓存且未过期直接复用。
  - **失效重试**：错误码 40001/40014/42001/42002/42003 视为失效，先刷新再重试调用。
  - **并发去重**：使用单例 Promise，避免同时多次刷新。
  - **手动刷新**：UI 可通过 `force_refresh` 触发强制刷新。
- 错误传播：将 `errcode/errmsg` 透传至调用层与 UI。

### 1.3. Formatter Service

Pure logic to transform internal block structures into final HTML for WeChat.

```typescript
import { ArticleData, ImageAsset } from '@/types/models';

export interface IFormatterService {
  /**
   * Formats the translated text and images into WeChat-compatible HTML.
   * Replaces image placeholders with uploaded URLs.
   */
  format(
    translatedText: string,
    images: Map<string, ImageAsset>, // Mapped by originalUrl
    styles?: string // Optional CSS override
  ): { html: string; markdown: string };
}
```

## 2. Repository Layer Interfaces

These interfaces abstract data persistence. Implementations reside in `src/background/repositories/`.

### 2.1. Memory Store (State Container)

Holds the *transient* state of the active tab's workflow. Data is lost on restart (by design).

```typescript
import { WorkflowContext } from '@/types/models';

export interface IMemoryStore {
  /**
   * Gets the workflow context for a specific tab.
   */
  getContext(tabId: number): WorkflowContext | undefined;

  /**
   * Updates the context. Uses a shallow merge strategy.
   */
  updateContext(tabId: number, partial: Partial<WorkflowContext>): void;

  /**
   * Clears data for a closed tab.
   */
  clearContext(tabId: number): void;
}
```

### 2.2. Settings Repository

Wrapper around `chrome.storage.sync`.

```typescript
import { AppSettings } from '@/types/models';

export interface ISettingsRepository {
  load(): Promise<AppSettings>;
  save(settings: Partial<AppSettings>): Promise<void>;
  
  /**
   * specialized method to handle token expiry logic
   */
  getValidAccessToken(): Promise<string | null>;
}
```

## 3. Workflow Design

The `WorkflowManager` orchestrates the process. It is a State Machine.

### 3.1. States

| State | Trigger | Action | Next State (Success) | Next State (Fail) |
| :--- | :--- | :--- | :--- | :--- |
| **IDLE** | Before user clicks “提取” | 已收到内容，但未启动流水线 | **EXTRACTING** (上报完成后即视为 done) | - |
| **EXTRACTING** | Entry | Send Msg to Content Script（已完成） | **PREPARING** | **ERROR** |
| **PREPARING** | Entry | **Parallel**: 1. Translate Body 2. Gen Title | **UPLOADING** | **ERROR** |
| **UPLOADING** | Entry | Upload Images (Cover -> Perm, Others -> Buf) | **FORMATTING** | **ERROR** |
| **FORMATTING** | Entry | Combine Text + Uploaded URLs -> HTML | **PUBLISHING** | **ERROR** |
| **PUBLISHING** | Entry | Create Draft (API) | **COMPLETED** | **ERROR** |
| **COMPLETED** | Entry | Notify UI | - | - |

### 3.2. User Interaction Hooks

*   **Regenerate Title**:
    *   Can be triggered in `PREPARING`, `UPLOADING`, `FORMATTING`, `PUBLISHING`, or `COMPLETED` states.
    *   Does **NOT** reset the workflow state.
    *   Updates `WorkflowContext.translation.title` and `WorkflowContext.titleSession.history`.
    *   If workflow is `COMPLETED`, the user must manually re-trigger "Publish" (or we update the draft if API supports it, but usually we just let them create a new draft).

## 4. Updated Data Models (Delta)

*Changes to `docs/DATA_MODELS.md` based on new requirements.*

```typescript
// In WorkflowContext
interface WorkflowContext {
  // ... existing fields
  
  // New: For Multi-turn Title Generation
  titleSession?: {
    history: ChatHistory[]; // Context for Gemini
    originalContentSample: string; // First 500 chars or full text used for title gen
  };
}

// In ImageAsset
interface ImageAsset {
  // ... existing fields
  
  // New: To track upload strategy
  uploadStrategy?: 'permanent' | 'buffer'; 
}

// In AppSettings, add Gemini GenerationConfig fields
interface AppSettings {
  // ... existing fields
  geminiTemperature?: number;
  geminiTopP?: number;
  geminiTopK?: number;
  geminiMaxOutputTokens?: number;
  geminiThinkingBudget?: number;
  geminiSystemInstruction?: string; // For global instructions
}

// WeChat Draft Payload (for IWeChatService.createDraft)
// This maps directly to the WeChat API's draft_add articles payload
export interface WeChatDraftPayload {
  articles: WeChatArticlePayload[];
}

export interface WeChatArticlePayload {
  article_type?: 'news' | 'newspic';
  title: string;
  author?: string;
  digest?: string;
  content: string; // HTML content
  content_source_url?: string;
  thumb_media_id: string; // REQUIRED for news type
  need_open_comment?: 0 | 1;
  only_fans_can_comment?: 0 | 1;
  // Add pic_crop_235_1, pic_crop_1_1 if needed for specific cropping
  // Add image_info, cover_info, product_info if newspic or product integration is needed
}
```
