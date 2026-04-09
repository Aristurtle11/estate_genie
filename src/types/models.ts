// Core data models for the TypeScript refactor.
// Derived from docs/DATA_MODELS.md and interface specs.

// ---------- Article items ----------

export type ArticleItem = HeadingItem | ParagraphItem | ImageItem;

export interface HeadingItem {
  kind: 'heading';
  level: 2 | 3 | 4;
  text: string;
}

export interface ParagraphItem {
  kind: 'paragraph';
  index?: number;
  text: string;
}

export type UploadStrategy = 'permanent' | 'buffer';

export interface ImageItem {
  kind: 'image';
  sequence: number;
  url: string;
  alt?: string;
  caption?: string;
  credit?: string;
  isSponsor?: boolean;
  sponsorId?: string;
  isBusinessCard?: boolean;
  uploadStrategy?: UploadStrategy;
}

// ---------- Image cache / upload state ----------

export interface ImageAsset {
  sequence: number;
  url: string;
  alt?: string;
  dataUrl?: string;
  mimeType?: string;
  size?: number;
  remoteUrl?: string;
  mediaId?: string;
  uploadedAt?: string; // ISO8601
  error?: string;
  isSponsor?: boolean;
  sponsorId?: string;
  isBusinessCard?: boolean;
  uploadStrategy?: UploadStrategy;
  localSrc?: string;
}

// ---------- Gemini types ----------

export interface GenerationConfig {
  temperature?: number;
  topP?: number;
  topK?: number;
  maxOutputTokens?: number;
  thinkingBudget?: number; // Gemini 2.5: maps to thinkingConfig.thinkingBudget
  thinkingLevel?: 'high' | 'low' | 'medium' | 'minimal'; // Gemini 3: maps to thinkingConfig.thinkingLevel
  systemInstruction?: string;
}

export interface ChatHistory {
  role: 'user' | 'model';
  parts: { text: string }[];
}

export interface GeneratedTitleEntry {
  text: string;
  createdAt: string;
  source: 'initial' | 'regenerated';
}

// ---------- Workflow context ----------

export type WorkflowStep =
  | 'extracting'
  | 'preparing'
  | 'uploading'
  | 'formatting'
  | 'publishing'
  | 'complete'
  | 'unknown';

export type WorkflowStatus = 'idle' | 'running' | 'success' | 'error';

export interface WorkflowContext {
  sourceUrl: string;
  title?: string;
  items: ArticleItem[];
  counts: {
    paragraphs: number;
    images: number;
    headings: number;
  };
  capturedAt?: string;
  cachedImages: ImageAsset[];
  translation?: {
    status: 'working' | 'done' | 'error';
    text: string;
    updatedAt: string;
    error?: string;
  };
  titleTask?: {
    status: 'working' | 'done' | 'error';
    text: string;
    updatedAt: string;
    warning?: string;
    error?: string;
  };
  generatedTitles?: GeneratedTitleEntry[];
  activeGeneratedTitleIndex?: number;
  titleSession?: {
    history: ChatHistory[];
    originalContentSample: string;
  };
  formatted?: {
    html: string;
    markdown: string | null;
    rawHtml?: string;
    digest?: string;
    updatedAt?: string;
  };
  wechatUploads?: ImageAsset[];
  wechatDraft?: { media_id: string; payload: WeChatDraftPayload; dryRun?: boolean };
  workflow?: {
    status: WorkflowStatus; // idle|running|success|error — 表示整体状态，不是步骤名
    currentStep: WorkflowStep;
    steps: Record<
      WorkflowStep,
      { status: 'pending' | 'running' | 'done' | 'error'; updatedAt?: string; error?: string }
    >;
    startedAt?: string;
    completedAt?: string;
    error?: string;
    message?: string;
  };
}

// ---------- Settings ----------

export interface AppSettings {
  updatedAt?: string;
  wechatUpdatedAt?: string;
  geminiUpdatedAt?: string;
  wechatAppId?: string;
  wechatAppSecret?: string;
  wechatAccessToken?: string;
  wechatTokenExpiresAt?: string;
  wechatDefaultAuthor?: string;
  wechatOriginUrl?: string;
  wechatThumbMediaId?: string;
  // Cloud proxy settings
  wechatProxyUrl?: string; // e.g., https://wechat-proxy-xxx.sh.run.tcloudbase.com
  wechatUseProxy?: boolean; // true = use proxy, false = direct API (needs IP whitelist)
  geminiApiKey?: string;
  geminiModel?: string; // default gemini-3.1-flash-lite-preview
  geminiTemperature?: number;
  geminiTopP?: number;
  geminiTopK?: number;
  geminiMaxOutputTokens?: number;
  geminiThinkingBudget?: number;
  geminiSystemInstruction?: string;
}

export interface SanitizedSettings {
  wechatHasCredentials: boolean;
  wechatConfigured: boolean;
  wechatMaskedToken?: string;
  wechatTokenExpiresAt?: string;
  wechatUpdatedAt?: string;
  wechatDefaultAuthor?: string;
  wechatOriginUrl?: string;
  geminiConfigured: boolean;
  geminiUpdatedAt?: string;
}

// ---------- WeChat payloads ----------

export interface WeChatDraftPayload {
  articles: WeChatArticlePayload[];
}

export interface WeChatArticlePayload {
  article_type?: 'news' | 'newspic';
  title: string;
  author?: string;
  digest?: string;
  content: string;
  content_source_url?: string;
  thumb_media_id: string;
  need_open_comment?: 0 | 1;
  only_fans_can_comment?: 0 | 1;
  pic_crop_235_1?: string;
  pic_crop_1_1?: string;
  image_info?: {
    image_list: { image_media_id: string }[];
  };
  cover_info?: {
    crop_percent_list?: {
      ratio?: string;
      x1?: string;
      y1?: string;
      x2?: string;
      y2?: string;
    }[];
  };
  product_info?: {
    footer_product_info?: {
      product_key?: string;
    };
  };
}

// ---------- History ----------

export interface HistoryEntry {
  sourceUrl: string;
  title: string;
  capturedAt: string;
  savedAt: string;
  counts: {
    paragraphs: number;
    images: number;
    headings: number;
  };
  items: ArticleItem[];
  images: Partial<ImageAsset>[];
  titleTask?: { status: string; text: string; updatedAt?: string; error?: string; warning?: string };
  generatedTitles?: GeneratedTitleEntry[];
  activeGeneratedTitleIndex?: number;
  translation?: { status: string; text: string; updatedAt?: string; error?: string };
  formatted?: { html: string; markdown: string | null; updatedAt?: string };
}

// ---------- Utility ----------

export interface FilenameSlug {
  title: string;
  capturedAt: string;
  host: string;
}
