/** @vitest-environment jsdom */
/* global window, globalThis */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkflowContext } from '@/types/models';

import { MessageType } from '@/types/messages';

const createDom = () => {
  document.body.innerHTML = `
    <div id="title-text"></div>
    <div id="status"></div>
    <div id="counts"></div>
    <div id="step-label"></div>
    <div id="step-elapsed"></div>
    <div id="loading"></div>
    <div id="error"></div>
    <div id="steps"></div>
    <div id="status-chip"></div>
    <div id="source-url"></div>
    <div id="capture-time"></div>
    <div id="error-bar" class="hidden"></div>
    <div id="title-status"></div>
    <div id="title-list"></div>
    <button id="btn-copy-title"></button>
    <div id="translation-status"></div>
    <textarea id="translation-text"></textarea>
    <div id="formatted-status"></div>
    <div id="formatted-preview"></div>
    <div id="image-grid"></div>
    <button id="btn-copy-html"></button>
    <button id="btn-copy-md"></button>
    <button id="btn-download-html"></button>
    <button id="btn-download-md"></button>
    <button id="btn-retry"></button>
    <button id="btn-regenerate"></button>
    <button id="btn-export"></button>
    <button id="btn-options"></button>
    <button id="btn-extract"></button>
  `;
};

describe('popup data flow', () => {
  beforeEach(() => {
    vi.resetModules();
    createDom();
  });

  it('renders incoming content update', async () => {
    const portListeners: Array<(msg: unknown) => void> = [];
    const port = {
      name: 'wash-articles',
      onMessage: { addListener: (fn: (msg: unknown) => void) => portListeners.push(fn) },
      onDisconnect: { addListener: () => undefined },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
    } as unknown as chrome.runtime.Port;
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    const g = globalThis as typeof globalThis & { chrome: typeof chrome };
    g.chrome = {
      runtime: {
        connect: vi.fn(() => port),
        sendMessage,
        openOptionsPage: vi.fn(),
      },
      tabs: {
        query: vi.fn().mockResolvedValue([{ id: 1 }]),
      },
    } as unknown as typeof chrome;

    await import('../index');
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await Promise.resolve();
    await Promise.resolve();

    // simulate broadcast from background
    const ctx: WorkflowContext = {
      sourceUrl: 'https://example.com',
      items: [],
      counts: { paragraphs: 2, images: 1, headings: 0 },
      cachedImages: [],
      workflow: {
        status: 'running',
        currentStep: 'preparing',
        steps: {} as NonNullable<WorkflowContext['workflow']>['steps'],
      },
    };
    portListeners.forEach((fn) =>
      fn({ type: MessageType.ContentUpdated, payload: { payload: ctx } })
    );

    expect(document.getElementById('counts')!.textContent).toContain('段落 2');
    expect(sendMessage).toHaveBeenNthCalledWith(1, {
      type: MessageType.RequestState,
      payload: { tabId: 1 },
    });
    expect(sendMessage).toHaveBeenNthCalledWith(2, {
      type: MessageType.GetContent,
      payload: { tabId: 1 },
    });
  });

  it('shows elapsed seconds while workflow is running and freezes on completion', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-26T12:00:10Z'));

    const portListeners: Array<(msg: unknown) => void> = [];
    const port = {
      name: 'wash-articles',
      onMessage: { addListener: (fn: (msg: unknown) => void) => portListeners.push(fn) },
      onDisconnect: { addListener: () => undefined },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
    } as unknown as chrome.runtime.Port;
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    const g = globalThis as typeof globalThis & { chrome: typeof chrome };
    g.chrome = {
      runtime: {
        connect: vi.fn(() => port),
        sendMessage,
        openOptionsPage: vi.fn(),
      },
      tabs: {
        query: vi.fn().mockResolvedValue([{ id: 1 }]),
      },
    } as unknown as typeof chrome;

    await import('../index');
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await Promise.resolve();
    await Promise.resolve();

    const runningCtx: WorkflowContext = {
      sourceUrl: 'https://example.com',
      items: [],
      counts: { paragraphs: 2, images: 1, headings: 0 },
      cachedImages: [],
      workflow: {
        status: 'running',
        currentStep: 'uploading',
        startedAt: '2026-03-26T12:00:00Z',
        steps: {
          extracting: { status: 'done' },
          preparing: { status: 'done' },
          uploading: { status: 'running' },
          formatting: { status: 'pending' },
          publishing: { status: 'pending' },
          complete: { status: 'pending' },
          unknown: { status: 'pending' },
        },
      },
    };

    portListeners.forEach((fn) =>
      fn({ type: MessageType.ContentUpdated, payload: { payload: runningCtx } })
    );

    expect(document.getElementById('step-label')!.textContent).toBe('当前：上传');
    expect(document.getElementById('step-elapsed')!.textContent).toBe('已耗时：10秒');

    vi.setSystemTime(new Date('2026-03-26T12:00:15Z'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(document.getElementById('step-elapsed')!.textContent).toBe('已耗时：16秒');

    const completedCtx: WorkflowContext = {
      ...runningCtx,
      workflow: {
        ...runningCtx.workflow!,
        status: 'success',
        currentStep: 'complete',
        completedAt: '2026-03-26T12:00:18Z',
        steps: {
          ...runningCtx.workflow!.steps,
          uploading: { status: 'done' },
          formatting: { status: 'done' },
          publishing: { status: 'done' },
          complete: { status: 'done' },
        },
      },
    };

    portListeners.forEach((fn) =>
      fn({ type: MessageType.ContentUpdated, payload: { payload: completedCtx } })
    );

    expect(document.getElementById('step-label')!.textContent).toBe('当前：完成');
    expect(document.getElementById('step-elapsed')!.textContent).toBe('耗时：18秒');

    vi.setSystemTime(new Date('2026-03-26T12:00:30Z'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(document.getElementById('step-elapsed')!.textContent).toBe('耗时：18秒');

    vi.useRealTimers();
  });

  it('shows immediate busy feedback when extraction is clicked', async () => {
    let resolveRunExtraction!: (value: unknown) => void;
    const sendMessage = vi.fn().mockImplementation((msg: { type: MessageType }) => {
      if (msg.type === MessageType.RequestState) return Promise.resolve({ ok: true });
      if (msg.type === MessageType.GetContent) {
        return Promise.resolve({
          payload: {
            sourceUrl: 'https://example.com',
            items: [],
            counts: { paragraphs: 1, images: 0, headings: 0 },
            cachedImages: [],
            title: '原始标题',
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
          } satisfies WorkflowContext,
        });
      }
      if (msg.type === MessageType.RunExtraction) {
        return new Promise((resolve) => {
          resolveRunExtraction = resolve;
        });
      }
      return Promise.resolve({ ok: true });
    });

    const port = {
      name: 'wash-articles',
      onMessage: { addListener: vi.fn() },
      onDisconnect: { addListener: vi.fn() },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
    } as unknown as chrome.runtime.Port;
    const g = globalThis as typeof globalThis & { chrome: typeof chrome };
    g.chrome = {
      runtime: {
        connect: vi.fn(() => port),
        sendMessage,
        openOptionsPage: vi.fn(),
      },
      tabs: {
        query: vi.fn().mockResolvedValue([{ id: 1 }]),
      },
    } as unknown as typeof chrome;

    await import('../index');
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await Promise.resolve();
    await Promise.resolve();

    const extractBtn = document.getElementById('btn-extract') as HTMLButtonElement;
    extractBtn.click();
    await Promise.resolve();

    expect(extractBtn.disabled).toBe(true);
    expect(extractBtn.textContent).toBe('提取中…');
    expect(document.getElementById('title-status')!.textContent).toBe('标题生成中…');
    expect(document.getElementById('step-label')!.textContent).toBe('当前：整理');

    resolveRunExtraction({ ok: true });
  });

  it('renders generated titles with wrapped text, supports copy, and lets one be set as current', async () => {
    const portListeners: Array<(msg: unknown) => void> = [];
    const port = {
      name: 'wash-articles',
      onMessage: { addListener: (fn: (msg: unknown) => void) => portListeners.push(fn) },
      onDisconnect: { addListener: () => undefined },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
    } as unknown as chrome.runtime.Port;
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(globalThis.navigator, {
      clipboard: { writeText },
    });
    const g = globalThis as typeof globalThis & { chrome: typeof chrome };
    g.chrome = {
      runtime: {
        connect: vi.fn(() => port),
        sendMessage,
        openOptionsPage: vi.fn(),
      },
      tabs: {
        query: vi.fn().mockResolvedValue([{ id: 1 }]),
      },
    } as unknown as typeof chrome;

    await import('../index');
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await Promise.resolve();
    await Promise.resolve();

    const ctx: WorkflowContext = {
      sourceUrl: 'https://example.com',
      items: [],
      counts: { paragraphs: 2, images: 1, headings: 0 },
      cachedImages: [],
      title: '第二个标题',
      titleTask: { status: 'done', text: '第二个标题', updatedAt: '2026-04-09T00:00:00.000Z' },
      generatedTitles: [
        { text: '第一个标题很长很长，需要在卡片里完整换行显示，不能被截断', createdAt: '2026-04-09T00:00:00.000Z', source: 'initial' },
        { text: '第二个标题', createdAt: '2026-04-09T00:01:00.000Z', source: 'regenerated' },
        { text: '第三个标题', createdAt: '2026-04-09T00:02:00.000Z', source: 'regenerated' },
      ],
      activeGeneratedTitleIndex: 1,
      workflow: {
        status: 'success',
        currentStep: 'complete',
        steps: {
          extracting: { status: 'done' },
          preparing: { status: 'done' },
          uploading: { status: 'done' },
          formatting: { status: 'done' },
          publishing: { status: 'done' },
          complete: { status: 'done' },
          unknown: { status: 'pending' },
        },
      },
    };

    portListeners.forEach((fn) =>
      fn({ type: MessageType.ContentUpdated, payload: { payload: ctx } })
    );

    const titleList = document.getElementById('title-list')!;
    const titleCards = Array.from(titleList.querySelectorAll('[data-title-card]'));
    expect(titleCards).toHaveLength(3);
    expect(titleCards.map((el) => el.querySelector('[data-title-text]')?.textContent?.trim())).toEqual([
      '第一个标题很长很长，需要在卡片里完整换行显示，不能被截断',
      '第二个标题',
      '第三个标题',
    ]);
    expect(titleCards[1]?.textContent).toContain('当前使用');
    expect(titleCards[0]?.querySelector('input')).toBeNull();

    const copyButtons = Array.from(titleList.querySelectorAll('[data-copy-title]')) as HTMLButtonElement[];
    copyButtons[1]?.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith('第二个标题');

    const currentCopyButton = document.getElementById('btn-copy-title') as HTMLButtonElement;
    currentCopyButton.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenLastCalledWith('第二个标题');

    const setCurrentButtons = Array.from(titleList.querySelectorAll('[data-set-current]')) as HTMLButtonElement[];
    setCurrentButtons[2]?.click();
    await Promise.resolve();
    expect(sendMessage).toHaveBeenCalledWith({
      type: MessageType.SelectGeneratedTitle,
      payload: { tabId: 1, index: 2 },
    });
  });
});
