/* eslint-env node */
import { describe, expect, it, vi } from 'vitest';

import { createController } from '../index';
import { MessageType } from '../../../types/messages';

import type { IMemoryStore } from '../../repositories/memory_store';
import type { SettingsRepository } from '../../repositories/settings_repository';
import type { WorkflowManager } from '../../services/workflow_manager';

const makePort = (opts?: { throwOnPost?: boolean }) => {
  const postMessage = vi.fn(() => {
    if (opts?.throwOnPost) throw new Error('Receiving end does not exist');
  });
  const onDisconnect = { addListener: vi.fn() };
  return { postMessage, onDisconnect } as unknown as chrome.runtime.Port;
};

const stubStore = (ctx: unknown): IMemoryStore => ({
  getContext: vi.fn().mockReturnValue(ctx),
  updateContext: vi.fn(),
  clearContext: vi.fn(),
});

const stubWorkflow = () =>
  ({
    start: vi.fn(),
    selectGeneratedTitle: vi.fn().mockResolvedValue({ sourceUrl: 'https://x', items: [] }),
  }) as unknown as WorkflowManager;

const stubSettingsRepo = () =>
  ({
    load: vi.fn().mockResolvedValue({ foo: 'bar' }),
    maskSecrets: <T>(s: T) => s,
    save: vi.fn(),
    refreshAccessToken: vi.fn().mockResolvedValue('token'),
  }) as unknown as SettingsRepository;

describe('controller', () => {
  it('returns unsupported for unknown type', async () => {
    const controller = createController({
      settingsRepo: stubSettingsRepo(),
      store: stubStore(null),
      workflow: stubWorkflow(),
      imageCache: { get: vi.fn() },
    });
    const resp = await controller.handleMessage(
      { type: 'nope' as MessageType, payload: {} },
      {} as chrome.runtime.MessageSender
    );
    expect(resp).toEqual({ ok: false, error: 'unsupported' });
  });

  it('RequestState broadcasts current context', async () => {
    const ctx = { sourceUrl: 'https://x', items: [] };
    const controller = createController({
      settingsRepo: stubSettingsRepo(),
      store: stubStore(ctx),
      workflow: stubWorkflow(),
      imageCache: { get: vi.fn() },
    });
    const port = makePort();
    controller.registerPort(port);
    await controller.handleMessage(
      { type: MessageType.RequestState, payload: undefined },
      { tab: { id: 1 } } as chrome.runtime.MessageSender
    );
    expect(port.postMessage).toHaveBeenCalledWith({
      type: MessageType.ContentUpdated,
      payload: { payload: ctx },
    });
  });

  it('broadcast swallows postMessage errors', () => {
    const controller = createController({
      settingsRepo: stubSettingsRepo(),
      store: stubStore(null),
      workflow: stubWorkflow(),
      imageCache: { get: vi.fn() },
    });
    const port = makePort({ throwOnPost: true });
    controller.registerPort(port);
    expect(() => controller.broadcast(MessageType.ContentUpdated, {})).not.toThrow();
  });

  it('SelectGeneratedTitle delegates to workflow with the requested index', async () => {
    const workflow = stubWorkflow();
    const controller = createController({
      settingsRepo: stubSettingsRepo(),
      store: stubStore({ sourceUrl: 'https://x', items: [] }),
      workflow,
      imageCache: { get: vi.fn() },
    });

    const resp = await controller.handleMessage(
      { type: MessageType.SelectGeneratedTitle, payload: { tabId: 9, index: 2 } },
      {} as chrome.runtime.MessageSender
    );

    expect((workflow as unknown as { selectGeneratedTitle: ReturnType<typeof vi.fn> }).selectGeneratedTitle)
      .toHaveBeenCalledWith(9, 2);
    expect(resp).toEqual({ ok: true });
  });
});
