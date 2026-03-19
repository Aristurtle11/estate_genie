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
    <div id="step"></div>
    <div id="loading"></div>
    <div id="error"></div>
    <div id="steps"></div>
    <button id="btn-retry"></button>
    <button id="btn-regenerate"></button>
    <button id="btn-export"></button>
    <button id="btn-options"></button>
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
});
