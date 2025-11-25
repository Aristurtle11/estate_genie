import { MessageType, validateMessage, type AnyMessage } from '@/types/messages';
import { chromeStorageAdapter } from '@/background/repositories/storage_adapter';
import { SettingsRepository } from '@/background/repositories/settings_repository';
import { stableTokenFetcher } from '@/background/services/wechat_token';

const settingsRepo = new SettingsRepository(chromeStorageAdapter, stableTokenFetcher);

chrome.runtime.onMessage.addListener((message: AnyMessage, _sender, sendResponse) => {
  const result = validateMessage(message);
  if (!result.ok) {
    sendResponse({ ok: false, error: result.error });
    return true;
  }

  (async () => {
    try {
      switch (message.type) {
        case MessageType.GetSettings: {
          const settings = await settingsRepo.load();
          sendResponse({ settings: settingsRepo.maskSecrets(settings) });
          break;
        }
        case MessageType.SaveSettings: {
          await settingsRepo.save(message.payload as unknown as Record<string, unknown>);
          sendResponse({ ok: true });
          break;
        }
        case MessageType.RefreshWeChatToken: {
          const payload = message.payload as { forceRefresh?: boolean } | undefined;
          const token = await settingsRepo.refreshAccessToken(payload?.forceRefresh);
          if (token) {
            sendResponse({ ok: true, accessToken: token });
          } else {
            sendResponse({ ok: false, error: 'token_unavailable' });
          }
          break;
        }
        default:
          sendResponse({ ok: false, error: 'unsupported' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown_error';
      sendResponse({ ok: false, error: msg });
    }
  })();

  return true; // keep channel open
});
