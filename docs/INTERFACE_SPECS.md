# Interface Specifications & Workflow Design

This document defines the TypeScript interfaces for the Service Layer and the Repository Layer, as well as the detailed state machine for the Extension Workflow. It reflects the refined requirements for multi-turn title generation and optimized WeChat image uploading.

> **Implementation Note:**
> 实现以下服务接口时，开发者和 AI **必须**严格参考外部 API 文档，以确保具体的 API 调用方式、请求/响应结构和错误处理完全符合要求：
> *   **Gemini API**: `chrome_extension_refact/docs/gemini_api/gemini_api_usage.md` (请查阅“多轮对话 (Chat)”和“Streaming responses”部分，以及 `GenerationConfig` 的详细说明，这对于 `ITranslatorService` 的实现至关重要。)
> *   **微信公众号 API**: `chrome_extension_refact/docs/wechat_official/` (请参考此目录下所有相关文档，特别是 `wechat_official_image-text_upload.md` 和 `wechat_official_permanent_pic_upload.md` 对图片上传接口的区分，以及 `wechat_official_draft_add.md` 中草稿创建的详细请求体结构。)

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
}
```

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
| **IDLE** | User clicks "Wash" | Initialize Context | **EXTRACTING** | - |
| **EXTRACTING** | Entry | Send Msg to Content Script | **PREPARING** | **ERROR** |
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
