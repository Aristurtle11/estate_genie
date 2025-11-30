# Data Models Specification

This document defines the core data structures for the TypeScript重构版（对应 `src/types/models.ts`）。字段需与现有 JS 行为保持兼容，并覆盖新版需求（多轮标题生成、封面与正文图区分、工作流状态等）。

> **Implementation Note**
> 实现或调整下列模型时，必须参考官方文档以保证字段和语义一致：
> * Gemini API: `chrome_extension_refact/docs/gemini_api/gemini_api_usage.md`（`GenerationConfig`、Chat 历史、多轮对话）
> * 微信公众号 API: `chrome_extension_refact/docs/wechat_official/*`（尤其是 token、永久素材上传、正文图片上传、草稿创建）

## 1. Article Items（提取后的线性结构）

```ts
export type ArticleItem = HeadingItem | ParagraphItem | ImageItem;
```

- **HeadingItem**
  - `kind: "heading"`
  - `level: 2 | 3 | 4`（从 DOM/编辑块提取，最小 2 最大 4）
  - `text: string`

- **ParagraphItem**
  - `kind: "paragraph"`
  - `index?: number`（提取时的段落序号）
  - `text: string`

- **ImageItem**
  - `kind: "image"`
  - `sequence: number`（图片在正文中的序号，后续上传/占位匹配依据；赞助图/名片图也参与编号）
  - `url: string`（原始 URL，必填）
  - `alt?: string`
  - `caption?: string`
  - `credit?: string`
  - `isSponsor?: boolean`（被 `ensureSponsorPlacement` 插入的赞助图）
  - `sponsorId?: string`（默认 `__wash_articles_sponsor__`）
  - `isBusinessCard?: boolean`（被强制附加的名片图）
  - `uploadStrategy?: "permanent" | "buffer"`（封面 / 正文图区分，重构新增）

## 2. ImageAsset（缓存/上传后的图片）

代表缓存到内存与上传后的状态，通常与 `ImageItem` 对应。

- `sequence: number`
- `url: string`（原图 URL）
- `dataUrl?: string`（缓存的 base64，用于上传）
- `mimeType?: string`
- `size?: number`（字节）
- `remoteUrl?: string`（微信 uploadImg 返回的可直接外链 URL）
- `mediaId?: string`（永久素材 media_id）
- `uploadedAt?: string` (ISO8601)
- `error?: string`
- `isSponsor?: boolean`
- `sponsorId?: string`
- `isBusinessCard?: boolean`
- `uploadStrategy?: "permanent" | "buffer"`
- `localSrc?: string`（上传参数中用到的本地引用，包括 dataUrl）

## 3. WorkflowContext（按 tab 维护）

- `sourceUrl: string`
- `title?: string`
- `items: ArticleItem[]`
- `counts: { paragraphs: number; images: number; headings: number }`
- `capturedAt?: string`
- `cachedImages: ImageAsset[]`
- `translation?: { status: "working" | "done" | "error"; text: string; updatedAt: string; error?: string }`
- `titleTask?: { status: "working" | "done" | "error"; text: string; updatedAt: string; warning?: string; error?: string }`
- `titleSession?: { history: ChatHistory[]; originalContentSample: string }`（多轮标题生成，重构新增）
- `formatted?: { html: string; markdown: string | null; rawHtml?: string; digest?: string; updatedAt?: string }`
- `wechatUploads?: ImageAsset[]`（包含 mediaId/remoteUrl）
- `wechatDraft?: { media_id: string; payload: WeChatDraftPayload; dryRun?: boolean }`
- `workflow?: { status: "idle" | "running" | "success" | "error"; currentStep: WorkflowStep; steps: Record<WorkflowStep, { status: "pending" | "running" | "done" | "error"; updatedAt?: string; error?: string }>; startedAt?: string; completedAt?: string; error?: string; message?: string }`

`WorkflowStep` 枚举参考：`extracting | preparing | uploading | formatting | publishing | complete | unknown`。  
`workflow.status` 取值 `idle | running | success | error`，用于表示整体流程状态（idle 仅作为全局状态，不是步骤）。

## 4. AppSettings（同步到 chrome.storage.sync）

- 时间戳：`updatedAt?: string`; `wechatUpdatedAt?: string`; `geminiUpdatedAt?: string`
- 微信：`wechatAppId`, `wechatAppSecret`, `wechatAccessToken`, `wechatTokenExpiresAt?: string`, `wechatDefaultAuthor?: string`, `wechatOriginUrl?: string`, `wechatThumbMediaId?: string`
- Gemini：`geminiApiKey`, `geminiModel`（默认 `gemini-2.5-pro`）
- 生成配置（与 GenerationConfig 对齐）：`geminiTemperature?: number; geminiTopP?: number; geminiTopK?: number; geminiMaxOutputTokens?: number; geminiThinkingBudget?: number; geminiSystemInstruction?: string`

## 5. Gemini Types

- `GenerationConfig`: mirror 官方 `GenerateContentConfig` 关键字段（temperature/topP/topK/maxOutputTokens/thinkingConfig/systemInstruction）。
- `ChatHistory`: `{ role: "user" | "model"; parts: { text: string }[] }`，保存多轮对话上下文。

## 6. WeChat Draft Payload

与官方 `draft_add` 请求体对齐。

```ts
export interface WeChatDraftPayload {
  articles: WeChatArticlePayload[];
}

export interface WeChatArticlePayload {
  article_type?: "news" | "newspic";
  title: string;
  author?: string;
  digest?: string;
  content: string; // HTML
  content_source_url?: string;
  thumb_media_id: string; // 封面需永久素材
  need_open_comment?: 0 | 1;
  only_fans_can_comment?: 0 | 1;
  // 可选扩展：pic_crop_235_1, pic_crop_1_1, image_info, cover_info, product_info
}
```

## 7. HistoryEntry（本地内存历史，限制 5 条）

- `sourceUrl: string`
- `title: string`
- `capturedAt: string`
- `savedAt: string`（写入历史时间）
- `counts: { paragraphs: number; images: number; headings: number }`
- `items: ArticleItem[]`
- `images: Partial<ImageAsset>[]`（精简版：sequence/url/remoteUrl/mediaId/uploadedAt/error/isSponsor）
- `titleTask?: { status: string; text: string; updatedAt?: string; error?: string; warning?: string }`
- `translation?: { status: string; text: string; updatedAt?: string; error?: string }`
- `formatted?: { html: string; markdown: string; updatedAt?: string }`

## 8. FilenameSlug & Export

`buildFilenameBase` 生成的基名由 `title + capturedAt + host` 组成，导出支持 `markdown|html|json`。类型仅在工具函数中使用，可在 `types/utils.ts` 记录辅助签名（可选）。

## 9. Notes on Compatibility

- 赞助图/名片图必须占位并参与序号；对应字段不可删除，否则上传与排版会错位。
- `uploadStrategy` 用于新旧上传逻辑平滑过渡：封面走 `uploadCoverImage`（永久素材），正文走 `uploadArticleImage`（buffer）。
- 时间字段一律 ISO8601 字符串；大小单位为字节；所有 Map/Record 类型在消息边界需可序列化。
