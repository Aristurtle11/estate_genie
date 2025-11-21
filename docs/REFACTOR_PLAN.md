# Refactoring Plan: Wash Articles Extension (TypeScript)

This plan outlines the steps to refactor the existing Chrome extension into a modern TypeScript project.
As a developer familiar with C and Linux Kernel, you can think of the architecture this way:
*   **Interfaces (`src/types.ts`)**: Header files (`.h`). Defines data structures and contracts.
*   **Content Script**: Device Driver. Interacts directly with the "hardware" (DOM).
*   **Background Service**: Kernel Module / Daemon. Runs persistently (mostly), manages state, handles I/O (Network), and orchestrates tasks.
*   **UI (Popup/Options)**: User Space Utilities. Interacts with the Daemon via IPC (Messaging).

## Phase 1: Environment & Toolchain Setup
**Goal**: specialized build environment for TypeScript.
1.  Initialize `package.json`.
2.  Install dependencies:
    *   `typescript`: The compiler.
    *   `vite`: Build tool (bundler).
    *   `vitest`: Testing framework.
    *   `@types/chrome`: Chrome API type definitions.
3.  Configure `tsconfig.json` (Strict typing).
4.  Configure `vite.config.ts` for multi-entry build (Background, Content, Popup, Options).

## Phase 2: Data Structures (The "Header Files")
**Goal**: Define the shape of data before writing logic.
1.  Create `src/types.ts`.
    *   Define `ArticleItem` (Heading, Paragraph, Image).
    *   Define `Settings` interface.
    *   Define `WorkflowState` enum/interface.
    *   Define `Message` types for IPC (Inter-Process Communication between UI and Background).

## Phase 3: Core Logic Libraries (Pure TS)
**Goal**: Implement "business logic" that is independent of Chrome APIs (mostly).
1.  **Settings Module** (`src/shared/settings.ts`):
    *   Default values, normalization logic, sensitive data masking.
2.  **Formatter** (`src/background/formatter.ts`):
    *   Logic to turn raw content blocks into HTML/Markdown.
    *   *Test*: Port `formatter.test.js` to `formatter.test.ts`.
3.  **Translator** (`src/background/translator.ts`):
    *   Class to handle Gemini API requests.
4.  **WeChat Service** (`src/background/wechat_service.ts`):
    *   Logic for uploading images and creating drafts.

## Phase 4: Storage & State (The "File System")
**Goal**: Manage persistence and in-memory state.
1.  **Storage Adapter** (`src/background/storage.ts`):
    *   Wrapper around `chrome.storage.local` / `sync`.
    *   *Note*: Unlike C, memory isn't manually managed, but we need to manage the *lifecycle* of data carefully.
2.  **State Store** (`src/background/state.ts`):
    *   In-memory store for the "Daemon" (Service Worker) to hold transient data (current article processing status).

## Phase 5: Content Extraction (The "Driver")
**Goal**: reliable data acquisition from the DOM.
1.  **Extractor** (`src/content/extractor.ts`):
    *   Pure logic to parse DOM nodes into `ArticleItem[]`.
    *   Equivalent to reading from a device register.
2.  **Content Script Entry** (`src/content/content_script.ts`):
    *   Injects the extractor.
    *   Listens for "syscalls" (messages) from the background.
3.  **UI Injection** (`src/content/ui.ts`):
    *   Injects the floating button into the page.

## Phase 6: Background Service (The "Daemon")
**Goal**: Orchestration.
1.  **Service Worker** (`src/background/service_worker.ts`):
    *   Initialize listeners (Install, Message, Connect).
    *   Implement the "Wash" pipeline: Extraction -> Translation -> Upload -> Format -> Publish.
    *   Manage the `Workflow` state machine.

## Phase 7: User Interface (User Space)
**Goal**: Control and Configuration.
1.  **Options Page** (`src/options/`):
    *   `index.html` & `options.ts`.
    *   Form for API Keys and WeChat creds.
2.  **Popup** (`src/popup/`):
    *   `index.html` & `popup.ts`.
    *   Display status, preview content, trigger actions.

## Phase 8: Final Assembly & Verification
1.  Create `manifest.json`.
2.  Run full build (`npm run build`).
3.  Load into Chrome `chrome://extensions` -> "Load Unpacked".
4.  Verify functionality on target sites.

## Manifest 与构建产物映射（新增）

| 角色/入口              | 源文件（ts/html）            | 期望产物路径（dist）     | Manifest 字段                          |
|------------------------|------------------------------|--------------------------|----------------------------------------|
| 后台 Service Worker    | src/background/index.ts      | dist/background.js       | `background.service_worker` + `"type":"module"` |
| 内容脚本               | src/content/index.ts         | dist/content.js          | `content_scripts[*].js`                |
| Popup                  | src/popup/index.html         | dist/popup/index.html    | `action.default_popup`                 |
| Options                | src/options/index.html       | dist/options/index.html  | `options_page`                         |

- `content_scripts.matches`: `["https://www.realtor.com/news/*", "https://www.realtor.com/advice/*"]`
- `host_permissions`: 与 matches 对齐（如扩展目标域，在此增加）。
- `permissions`: `["downloads", "storage", "scripting", "tabs", "activeTab"]`（保持现有功能）。
- `web_accessible_resources`: 确保 `asset/long.png`, `asset/squre.png`, `asset/translate_prompts.txt` 等静态文件可访问，可使用：
  ```json
  {
    "resources": ["asset/*"],
    "matches": ["<all_urls>"]
  }
  ```
- 输出命名约定：Vite/Rollup 设置 `entryFileNames: "[name].js"`，保证上表文件名稳定与 Manifest 引用一致。
- 资源复制：使用 `publicDir` 或 Rollup copy 插件将 `asset/*` 原样复制到 dist，使路径保持 `asset/...` 以匹配 `web_accessible_resources`。

## 下载与权限要求（新增）

- Manifest 必须保留：
  - `downloads` 权限（用于导出 HTML/Markdown/JSON）。
  - `storage`、`scripting`、`activeTab`、`tabs`（与现有功能保持一致）。
- 静态资源必须打包并可通过 `chrome.runtime.getURL` 访问：
  - `asset/long.png`、`asset/squre.png`（赞助/名片图）
  - `asset/translate_prompts.txt`（翻译提示词）
- 多入口构建后，输出文件名需与 manifest 对齐（`background.service_worker`、`content_scripts[*].js`、`action.default_popup`、`options_page`）。

## 构建配置修正（新增）

- 修正 `vit.config.ts`：将 `defibeConfig` 更正为 `defineConfig`，并更新入口列表以匹配重构目录（background/index.ts、content/index.ts、popup/index.html、options/index.html 等）。
- 确保 Rollup 输出使用稳定命名：`entryFileNames: "[name].js"`，以便 manifest 静态引用。
- 可选：为资源复制配置（publicDir 或 Rollup copy 插件）确保 asset 文件被拷贝。
- **已执行**：`vite.config.ts` 已重命名并配置 alias（@/@shared/@types）、`publicDir: "public"`，多入口与上表一致。新增入口时务必同步更新此文件。

## 构建与静态资源拷贝流程（新增）

唯一方案：使用 Vite 默认 `publicDir`
- 将 `asset/` 目录放置于 `chrome_extension_refact/public/asset/`（保持目录名和文件名不变）。
- 保持 `vite.config.ts` 的 `publicDir` 默认值为 `"public"`。
- 构建时，Vite 会原样将 `public/asset/*` 复制到 `dist/asset/*`，路径与代码中的 `chrome.runtime.getURL("asset/xxx")`、Manifest `web_accessible_resources` 完全一致。

验证清单
- 运行 `npm run build` 后，确认 `dist/asset/long.png`、`dist/asset/squre.png`、`dist/asset/translate_prompts.txt` 均存在。
- 检查 `dist/background.js`、`dist/content.js` 等入口文件存在且与 Manifest 路径匹配。
- 任何资源 404 时，首先检查 `public/asset` 是否齐全，其次确认 Vite 输出目录中路径是否为 `dist/asset/...`。
 - 已执行：`asset/` 目录已复制到 `public/asset/`。后续新增静态文件请放到该目录。

## 安全与密钥管理（新增）

- 存储策略：
  - Gemini API Key、WeChat AppID/AppSecret、Access Token 仅存 `chrome.storage.sync`。
  - UI 显示时遮罩（只露后 4 位），严禁在日志/错误中打印完整值。
  - Access Token 刷新结果同样遮罩，不写入任何代码文件。
- 访问范围：
  - 只有后台 Service Worker 和 Options/Popup 读取/写入设置；内容脚本不可访问密钥。
  - IPC 消息返回的设置使用 SanitizedSettings（已遮罩）。
- 构建与源代码：
  - 禁止把 Key/Secret/Token 写进源码、测试用例或 `.env` 被打包进 dist。
  - CI/测试使用 mock/占位符；提交前检查 diff 中无敏感值。
- 日志与错误：
  - 记录错误时仅带错误码/状态，不输出 token/key。
  - 如需调试敏感信息，限本地临时日志，提交前移除。
- 发布前检查：
  - 确认 `.env*` 未进入仓库；`public/` 下无敏感文件；`dist` 不包含任何密钥文本。

## 代码质量基线（新增）

- TypeScript 严格度：`strict: true`，开启 `noImplicitAny`、`noImplicitThis`、`strictNullChecks`、`noUnusedLocals`、`noUnusedParameters`、`noFallthroughCasesInSwitch`。
- Lint：使用 ESLint + `@typescript-eslint`，规则至少包含：
  - 禁用 `any`（或要求有注释豁免）
  - 禁止未使用变量（允许 `_` 前缀例外）
  - 禁止 console.log 留在产物（warn/error 级别）
  - import 顺序/重复检测
- 格式化：Prettier 统一代码风格（2 空格/末尾分号可按团队约定）；Lint 与 Prettier 通过 eslint-config-prettier 协调。
- 提交前必跑脚本：`npm run lint && npm run test && npm run build`（至少 lint+test；前期可将 build 设为可选，但发布前必须通过）。
- 测试要求：关键业务/状态机/服务接口必须有单测；暂不强制覆盖率阈值，待用例补齐后设定（如行覆盖率 70% 以上）。
- 不允许的模式：裸露密钥/Token、将 Key 硬编码进源码/测试、在内容脚本中直接调用后台敏感接口、长相对路径代替别名。
- 文档同步：新增/修改 lint 或 tsconfig 规则时，需更新本节，避免规则漂移。

## 发布与版本管理（新增）

- 版本号：采用语义化版本（MAJOR.MINOR.PATCH）；功能改动递增 MINOR，修复递增 PATCH。
- 发布前检查（必须通过）：`npm run lint && npm run test && npm run build`，并在目标站点手动验收一次完整流程（提取→翻译/标题→上传→排版→草稿）。
- 打包/分发：
  - 内测/开发：使用 `dist/` 目录，`chrome://extensions` 选择“加载已解压的扩展”。
  - 若提交商店：将 `dist/` 压缩为 zip 上传，确保 manifest 与 dist 文件名一致。
- 标记与记录：
  - 发布时创建 git tag（如 `v1.2.0`），更新 CHANGELOG（主要变更、已知问题）。
  - 若草稿/标题行为有变更，在发布日志中注明，便于用户知晓。
- 版本同步：发布前确保 `manifest.json` 的 `version` 与 `package.json` 的 `version` 一致；tag 名与两处版本对齐。

## 运行与调试指引（新增）

本节旨在提供“照抄即跑”的步骤和常见问题排查。

### 工具版本与脚本（新增）
- Node 版本：推荐 Node 20.x（系统安装或 nvm 均可；如未用 nvm，请确保本机 Node 版本≥20）。
- package.json 标准脚本（请统一使用）：
  - `npm run lint`：运行 ESLint（依赖 @typescript-eslint + eslint-config-prettier）
  - `npm run test`：运行 Vitest 单元测试
  - `npm run build`：Vite 多入口构建产物到 dist
  - 可选：`npm run typecheck`（tsc --noEmit）、`npm run format`（Prettier）

### 安装
```bash
cd chrome_extension_refact
npm install
```

### 构建
```bash
npm run build
```
输出在 `dist/`，包含 `background.js`、`content.js`、`popup/index.html`、`options/index.html`，以及 `asset/*`。

### 测试
```bash
npm run test
```
如需单测覆盖率，可后续添加 `npm run test -- --coverage`。

### 加载扩展
1. 打开 `chrome://extensions`，开启“开发者模式”。
2. 点击“加载已解压的扩展程序”，选择 `chrome_extension_refact/dist`。
3. 验证 popup/options 能正常打开，后台 service worker 无报错。

### 调试技巧
- **后台 Service Worker 日志**：`chrome://extensions` → 该扩展 → “Service Worker” 链接，打开 DevTools。
- **内容脚本调试**：在目标页面（realtor.com/news 或 advice）打开 DevTools Sources，找到 `content.js`。
- **消息流检查**：使用 DevTools Console 观察 `wash-articles/*` 消息；确保 MessageType 与文档一致。
- **网络与权限**：若图片抓取 CORS 失败，检查 `wash-articles/capture-image` 是否从内容脚本兜底；若 404，检查 `dist/asset/*` 是否存在并在 Manifest 的 `web_accessible_resources` 中。
- **Token 问题**：Access Token 失效时应自动刷新；若多次失败，检查 AppID/AppSecret 配置和网络可达性。

### 常见故障排查
- **资产 404**：确认 `public/asset/*` 是否存在并重新构建；查看 dist 路径是否为 `dist/asset/...`。
- **Popup 无内容**：检查 `wash-articles/content` 是否发送成功；在背景页查看 store 是否有 `sourceUrl/items`。
- **翻译/标题失败**：确认 Gemini API Key 已配置，且未被日志输出遮罩截断；查看响应错误信息。
- **导出失败**：确认 `downloads` 权限在 Manifest 中；检查浏览器下载设置是否阻止。

### 域名/权限扩展指引（新增）
- 如需支持新站点，请同步修改：
  - `manifest.json` 的 `content_scripts.matches`
  - `manifest.json` 的 `host_permissions`
  - 代码中的白名单/前缀（如内容脚本里的 `allowedPrefixes`）
- 更新后重新构建，并在新站点验证内容脚本注入、抓取、图片下载是否正常。

## 路径别名与 tsconfig 约定（新增）

统一启用别名，避免深层 `../../`：
- 别名规范：
  - `@/*` → `src/*`
  - `@shared/*` → `src/shared/*`
  - `@types/*` → `src/types/*`
- `tsconfig.json`：
  ```json
  {
    "compilerOptions": {
      "baseUrl": ".",
      "paths": {
        "@/*": ["src/*"],
        "@shared/*": ["src/shared/*"],
        "@types/*": ["src/types/*"]
      }
    }
  }
  ```
- `vite.config.ts`：
  ```ts
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@types': path.resolve(__dirname, 'src/types'),
    },
  },
  ```
- Vitest（同 Vite 配置，或通过 `test.alias` / `resolve.alias` 保持一致）。
- ESLint：如使用 `eslint-import-resolver-alias` 或 TypeScript resolver，配置与上面路径保持一致。
- 代码书写约定：新代码一律使用别名；迁移旧模块时同步替换相对路径。

## 测试迁移计划（新增）

- 迁移现有 JS 测试到 TS/Vitest：
  - `formatter.test`（HTML/Markdown 渲染）
  - `wechat_service.test`（上传/草稿创建/错误码）
  - `storage.test`、`settings.test`
- 新增覆盖：
  - 控制器消息分发与 payload 校验。
  - WorkflowManager 状态机：成功流、失败流、标题重新生成。
  - TranslatorService：配置覆写、缺少 API Key 错误、finishReason 处理。
  - WeChatService：封面 vs 正文上传策略、token 失效重试（含 stable_token）。
  - Extractor：jsdom 驱动的 DOM 解析，用 mock HTML 覆盖不同结构。
