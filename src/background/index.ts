import { validateMessage, type AnyMessage } from '@/types/messages';
import { chromeStorageAdapter } from '@/background/repositories/storage_adapter';
import { SettingsRepository } from '@/background/repositories/settings_repository';
import { stableTokenFetcher } from '@/background/services/wechat_token';
import { createController } from '@/background/controllers';
import { MemoryStore } from '@/background/repositories/memory_store';
import { TranslatorService, createGeminiClient } from '@/background/services/translator_service';
import { WeChatService } from '@/background/services/wechat_service';
import { WeChatProxyService } from '@/background/services/wechat_proxy_service';
import { FormatterService } from '@/background/services/formatter_service';
import { WorkflowManager } from '@/background/services/workflow_manager';
import { ImageCache } from '@/background/services/image_cache';

// Some third-party libs expect window; alias it in service worker
if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = globalThis;
}

const settingsRepo = new SettingsRepository(chromeStorageAdapter, stableTokenFetcher);
const memoryStore = new MemoryStore();

// Lazy Gemini client factory
const translator = new TranslatorService(
  {
    async generateContent(args) {
      const apiKey = (await settingsRepo.load()).geminiApiKey ?? '';
      const client = await createGeminiClient(apiKey);
      return client.generateContent(args);
    },
    createChat(args) {
      const apiKeyPromise = settingsRepo.load().then((s) => s.geminiApiKey ?? '');
      let realClient: Awaited<ReturnType<typeof createGeminiClient>> | null = null;
      const ensure = async () => {
        if (!realClient) {
          const key = await apiKeyPromise;
          realClient = await createGeminiClient(key);
        }
        return realClient;
      };
      return {
        async sendMessage(input) {
          const client = await ensure();
          return client.createChat(args).sendMessage(input);
        },
      };
    },
  },
  () => settingsRepo.load()
);

// Default proxy URL - user's deployed cloud hosting service
const DEFAULT_PROXY_URL = 'https://wechat-proxy-209755-7-1392526358.sh.run.tcloudbase.com';

// Use proxy service by default (no IP whitelist needed)
const wechatProxy = new WeChatProxyService(DEFAULT_PROXY_URL, fetch);

// Keep direct service as fallback (requires IP whitelist)
const wechatDirect = new WeChatService(
  () => settingsRepo.getValidAccessToken(),
  () => settingsRepo.refreshAccessToken(),
  fetch
);

// Use proxy by default - can be switched via settings later
const wechat = wechatProxy;

const formatter = new FormatterService();
const imageCache = new ImageCache(memoryStore);

// 先创建 workflow（暂时没有 broadcast），稍后注入
const workflow = new WorkflowManager({
  store: memoryStore,
  translator,
  wechat,
  formatter,
  settingsRepo,
  imageCache,
});

const controller = createController({ settingsRepo, store: memoryStore, workflow, imageCache });

// 将 controller 的 broadcast 方法注入到 workflow
// 这样 workflow 状态变化时可以广播给 popup
(workflow as any).deps.broadcast = controller.broadcast;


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
