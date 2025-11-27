/* eslint-disable no-undef */
/* eslint-env browser */
import type { ArticleItem } from '@/types/models';

import { resolveAdapter } from '@/content/adapters';
import { MessageType } from '@/types/messages';

function sendContent(items: ArticleItem[], title?: string) {
  chrome.runtime.sendMessage({
    type: MessageType.ContentCaptured,
    payload: {
      sourceUrl: window.location.href,
      items,
      capturedAt: new Date().toISOString(),
      title,
    },
  });
}

(() => {
  try {
    const currentUrl = window.location.href;
    const adapter = resolveAdapter(currentUrl);
    const items = adapter(document, currentUrl);
    const title = document.querySelector('h1')?.textContent?.trim() || undefined;
    if (items.length > 0) {
      sendContent(items, title);
    }
  } catch (err) {
    // Silently ignore in content script to avoid user-facing errors
    console.error('content extraction error', err);
  }
})();
