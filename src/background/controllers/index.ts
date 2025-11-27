import { MessageType, type AnyMessage } from '@/types/messages';
import type { SettingsRepository } from '@/background/repositories/settings_repository';

type HandlerContext = {
  sender: chrome.runtime.MessageSender;
  deps: ControllerDeps;
};

type Handler = (payload: unknown, ctx: HandlerContext) => unknown | Promise<unknown>;

export type ControllerDeps = {
  settingsRepo: SettingsRepository;
};

export type Controller = {
  handleMessage: (msg: AnyMessage, sender: chrome.runtime.MessageSender) => Promise<unknown>;
  registerPort: (port: chrome.runtime.Port) => void;
  broadcast: (type: MessageType, payload: unknown) => void;
};

export function createController(deps: ControllerDeps): Controller {
  const ports = new Set<chrome.runtime.Port>();

  const handlers: Record<MessageType, Handler> = {
    [MessageType.GetSettings]: async (_payload, { deps: { settingsRepo } }) => {
      const settings = await settingsRepo.load();
      return { settings: settingsRepo.maskSecrets(settings) };
    },
    [MessageType.SaveSettings]: async (payload, { deps: { settingsRepo } }) => {
      await settingsRepo.save(payload as Record<string, unknown>);
      return { ok: true };
    },
    [MessageType.RefreshWeChatToken]: async (payload, { deps: { settingsRepo } }) => {
      const force = (payload as { forceRefresh?: boolean } | undefined)?.forceRefresh;
      const token = await settingsRepo.refreshAccessToken(force);
      if (token) return { ok: true, accessToken: token };
      return { ok: false, error: 'token_unavailable' };
    },
  };

  const handleMessage = async (
    msg: AnyMessage,
    sender: chrome.runtime.MessageSender
  ): Promise<unknown> => {
    const handler = handlers[msg.type];
    if (!handler) {
      return { ok: false, error: 'unsupported' };
    }
    return handler(msg.payload, { sender, deps });
  };

  const registerPort = (port: chrome.runtime.Port) => {
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
  };

  const broadcast = (type: MessageType, payload: unknown) => {
    ports.forEach((port) => {
      try {
        port.postMessage({ type, payload });
      } catch (err) {
        // Swallow "Receiving end does not exist" and similar noise.
        void err;
      }
    });
  };

  return { handleMessage, registerPort, broadcast };
}
