import { validateMessage, type AnyMessage } from '@/types/messages';
import { chromeStorageAdapter } from '@/background/repositories/storage_adapter';
import { SettingsRepository } from '@/background/repositories/settings_repository';
import { stableTokenFetcher } from '@/background/services/wechat_token';
import { createController } from '@/background/controllers';

const settingsRepo = new SettingsRepository(chromeStorageAdapter, stableTokenFetcher);
const controller = createController({ settingsRepo });

chrome.runtime.onMessage.addListener((message: AnyMessage, sender, sendResponse) => {
  const result = validateMessage(message);
  if (!result.ok) {
    sendResponse({ ok: false, error: result.error });
    return true;
  }

  controller
    .handleMessage(message, sender)
    .then((resp) => sendResponse(resp))
    .catch((err) => {
      const msg = err instanceof Error ? err.message : 'unknown_error';
      sendResponse({ ok: false, error: msg });
    });

  return true; // keep channel open for async responses
});

chrome.runtime.onConnect.addListener((port) => {
  controller.registerPort(port);
});
