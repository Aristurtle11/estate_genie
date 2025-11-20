# Architecture Design

## 1. Core Principles

*   **In-Memory State with Reliability**: While persistence (IndexedDB) is explicitly excluded per requirements, the internal state management must be robust. We will use a centralized **State Container** in the Service Worker to hold volatile data (drafts, extracted content).
    *   *Note*: Users accept that data is lost if the browser restarts or the Service Worker terminates.
*   **Controller-Service-Repository Pattern**: The monolithic `service_worker.js` will be decomposed into three distinct layers to improve maintainability and testability.
*   **Strict Type Safety**: TypeScript will be used to enforce contracts, especially for IPC (Inter-Process Communication) between the Content Script, Popup, and Background Service.

## 2. High-Level Architecture

The system follows a standard Chrome Extension architecture, enhanced with structured messaging and layered logic.

```mermaid
graph TD
    subgraph "Content Context"
        CS[Content Script] -->|Extracts| DOM[DOM]
        UI[Floating UI] -->|User Action| CS
    end

    subgraph "Extension Context (Background)"
        Controller[Controller Layer]
        Service[Service Layer]
        Repo[Repository Layer]
        
        Controller -->|Orchestrates| Service
        Service -->|Reads/Writes| Repo
        Service -->|Calls| ExternalAPIs[External APIs (WeChat/Gemini)]
    end

    subgraph "UI Context"
        Popup[Popup / Options]
    end

    CS -->|Typed Message| Controller
    Popup -->|Typed Message| Controller
    Controller -->|Broadcast State| Popup
```

## 3. Module Design (The Three Layers)

### 3.1. Controller Layer (`src/background/controllers/`)
*   **Role**: The entry point for all incoming messages. It routes requests to the appropriate Service.
*   **Responsibilities**:
    *   Listen to `chrome.runtime.onMessage`.
    *   Validate message payloads (via TS types).
    *   Call specific methods in the Service Layer.
    *   Send responses back to the UI/Content Script.
*   **Example**: `WorkflowController` handles `START_WASH` messages.

### 3.2. Service Layer (`src/background/services/`)
*   **Role**: Contains the "Business Logic". Pure TypeScript classes, decoupled from Chrome APIs where possible.
*   **Modules**:
    *   `WorkflowManager`: A State Machine managing the lifecycle (Extracting -> Translating -> Uploading -> Formatting -> Publishing).
    *   `TranslatorService`: Encapsulates Gemini API interactions.
    *   `WeChatService`: Handles image uploading and draft creation.
    *   `FormatterService`: Transforms text blocks into HTML/Markdown.

### 3.3. Repository Layer (`src/background/repositories/`)
*   **Role**: Abstraction for data storage.
*   **Modules**:
    *   `MemoryStore`: A Singleton class holding the current active article data (Title, Content, Images). *Replaces `state.js`*.
    *   `SettingsRepository`: Wrapper around `chrome.storage.sync` for loading/saving user config (API keys).

## 4. Communication Protocol (Typed Messages)

We will eliminate "magic strings" by defining a strict Message Protocol in `src/types/messages.ts`.

### 4.1. Message Structure
```typescript
export interface BaseMessage {
  type: MessageType;
  payload?: unknown;
}
```

### 4.2. Message Definitions (Examples)
*   **`EXTRACT_CONTENT`**:
    *   Source: Popup/UI
    *   Target: Content Script
    *   Payload: `None`
*   **`CONTENT_CAPTURED`**:
    *   Source: Content Script
    *   Target: Background
    *   Payload: `ArticleData`
*   **`START_WORKFLOW`**:
    *   Source: Popup
    *   Target: Background
    *   Payload: `{ tabId: number }`

## 5. Directory Structure (Refactored)

```text
src/
├── background/
│   ├── controllers/       # Message handlers
│   ├── services/          # Business logic (Translator, WeChat)
│   ├── repositories/      # Data access (MemoryStore, Settings)
│   └── index.ts           # Entry point (Service Worker setup)
├── content/
│   ├── extractor/         # Pure DOM parsing logic
│   ├── ui/                # Floating button & overlays
│   └── index.ts           # Entry point
├── popup/                 # UI logic
├── options/               # Settings page logic
├── shared/                # Code shared between contexts
│   ├── settings.ts
│   └── utils.ts
└── types/                 # Type Definitions (The "Header Files")
    ├── models.ts          # Article, Image, Settings interfaces
    └── messages.ts        # Message Protocol definitions
```

## 6. Migration Strategy

1.  **Define Types**: Create `src/types/` first.
2.  **Port Utilities**: Move simple logic (Formatter, Extractor) to TS.
3.  **Build Repositories**: Implement `SettingsRepository` and `MemoryStore`.
4.  **Build Services**: Port `Translator` and `WeChat` services.
5.  **Build Controllers**: Implement message routing.
6.  **Connect Entry Points**: Wire everything up in `background/index.ts`.

## 7. 图片缓存与抓取策略（新增）

目标：兼容现有行为并在 TS 重构中保持一致。

- **缓存位置与作用域**：使用内存 Map，key 为 `sourceUrl`，值为 `ImageAsset[]`（见 DATA_MODELS）。限制作用域在服务工作线程生命周期内，无落盘。
- **写入时机**：收到内容后立即调用 `saveImages(sourceUrl, mergedImages)`；上传成功后合并并再次写入。
- **读取**：`loadImages(sourceUrl)`；若无缓存返回空数组。
- **清理**：标签关闭时 `clearImages(sourceUrl)`；历史清理不影响缓存（除非对应 tab 清理）。
- **去重与排序**：按 `image.url` 去重；排序规则基于 `sequence`，若无则保持原 index，作为上传与占位匹配依据。
- **抓取流程**：
  - 直接 `fetch` 图片为 ArrayBuffer → DataURL 缓存（带 `mimeType`、`size`）。
  - 若 CORS/网络失败且有 tabId，后台向内容脚本发送 `wash-articles/capture-image`，由页面内 `canvas` 绘制生成 dataUrl 兜底。
  - 赞助图与名片图：通过 `ensureSponsorDataUrl` / `ensureProfileCardDataUrl` 预读资源并缓存，以 dataUrl 直接写入缓存，不走网络抓取。
- **迁移占位**：保留 `migrateImageCacheIfNeeded` 占位实现，未来可扩展为 IndexedDB/持久化；当前为 no-op。
- **错误处理**：抓取失败的图片仍写入缓存并带上 `error` 字段，保证序号连续，上传阶段可感知并决定跳过/报错。
- **与上传策略的衔接**：缓存项需带 `uploadStrategy`（permanent/buffer），上传时按策略选择 WeChat 接口；未指定则默认正文图 buffer，封面候选在业务层决定。

## 8. 赞助图与名片插入规则（新增）

- **资源**：`asset/long.png`（赞助图），`asset/squre.png`（名片图，注意文件名拼写）。需在构建产物中复制并可通过 `chrome.runtime.getURL` 获取。
- **插入时机**：在内容接收后，`ensureSponsorPlacement` 将：
  - 检测是否已有赞助图；若无，则找到段落最多的图片间隙，在其后插入赞助图。赞助图 `sequence` 设为 `Number.MAX_SAFE_INTEGER` 后再整体重排。
  - 若无名片图，则在末尾追加名片图并赋予下一个序号。
- **序号重排**：插入后，对所有图片按出现顺序重新分配 `sequence = 1..n`，确保占位与上传一致。
- **标记**：
  - 赞助图：`isSponsor: true`，`sponsorId: "__wash_articles_sponsor__"`。
  - 名片图：`isBusinessCard: true`。
- **上传策略**：
  - 赞助图默认走正文 buffer 上传（不占永久素材配额），可按需在业务层配置为 `uploadStrategy = "buffer"`。
  - 名片图通常作为正文附图，不用作封面。
- **排版行为**：
  - 赞助图渲染后附带间距行（Spacer）。
  - 名片图在排版中单独渲染为“业务卡片”版块，带固定文案（见 Formatter 章节）；若后续要可配置，应抽取到设置或模板。

## 9. 品牌化文案与格式化约定（新增）

- **固定文案与样式来源**：当前 Formatter 固定输出“刘云飞 注册房地产经纪人”名片区块，包含资质、优势、服务范畴等中文文案，并使用内联样式（浅色背景、圆角、阴影）。需要决定：
  - 是否保留为默认模板；
  - 是否允许通过设置覆盖/关闭。
- **样式组织**：现实现为内联 CSS 常量（ARTICLE_STYLE / PARAGRAPH_STYLE / HEADING_STYLES / IMAGE_STYLE / BUSINESS_*）。重构时可：
  - 保持内联（符合 MV3 背景脚本直接生成 HTML 的现状）；
  - 或抽取到可配置的样式字符串/主题对象。
- **Markdown 输出**：JS 版本中 `markdown` 返回为 `null`（formatter.js），仅 HTML 用于公众号草稿。若需要 Markdown 预览/导出，可在重构时实现 `renderMarkdown`。
- **赞助/名片与排版交互**：赞助图仅添加 spacer；名片图在正文末尾生成独立卡片，正文中不重复渲染该图片的常规图块。
- **多语言与国际化**：当前文案与样式面向中文公众号；若后续需多语言，建议将文案、字号、字体等放入配置。
