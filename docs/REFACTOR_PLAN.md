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
