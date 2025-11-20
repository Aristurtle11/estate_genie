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
