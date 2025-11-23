import { chromeStorageAdapter } from '@/background/repositories/storage_adapter';
import { SettingsRepository } from '@/background/repositories/settings_repository';
import { stableTokenFetcher } from '@/background/services/wechat_token';
import { MessageType, validateMessage } from '@/types/messages';
import type { AnyMessage } from '@/types/messages';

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
          await settingsRepo.save(message.payload as any);
          sendResponse({ ok: true });
          break;
        }
        case MessageType.RefreshWeChatToken: {
          const token = await settingsRepo.refreshAccessToken(message.payload?.forceRefresh);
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
    } catch (err: any) {
      sendResponse({ ok: false, error: err?.message ?? 'unknown_error' });
    }
  })();

  return true; // keep message channel open for async
});
