/* eslint-env node */
import { describe, expect, it, vi } from 'vitest';

import { createController } from '../index';
import { MessageType } from '../../../types/messages';

const makePort = (opts?: { throwOnPost?: boolean }) => {
  const postMessage = vi.fn(() => {
    if (opts?.throwOnPost) throw new Error('Receiving end does not exist');
  });
  const onDisconnect = { addListener: vi.fn() };
  return { postMessage, onDisconnect } as unknown as chrome.runtime.Port;
};

const stubStore = (ctx: any) =>
  ({
    getContext: vi.fn().mockReturnValue(ctx),
    updateContext: vi.fn(),
  }) as any;

const stubWorkflow = () =>
  ({
    start: vi.fn(),
  }) as any;

const stubSettingsRepo = () =>
  ({
    load: vi.fn().mockResolvedValue({ foo: 'bar' }),
    maskSecrets: (s: any) => s,
    save: vi.fn(),
    refreshAccessToken: vi.fn().mockResolvedValue('token'),
  }) as any;

describe('controller', () => {
  it('returns unsupported for unknown type', async () => {
    const controller = createController({
      settingsRepo: stubSettingsRepo(),
      store: stubStore(null),
      workflow: stubWorkflow(),
      imageCache: { get: vi.fn() },
    });
    const resp = await controller.handleMessage({ type: 'nope' as MessageType, payload: {} }, {} as any);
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
    await controller.handleMessage({ type: MessageType.RequestState, payload: undefined }, { tab: { id: 1 } } as any);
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
});
