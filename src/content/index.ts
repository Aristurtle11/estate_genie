/* eslint-disable no-undef */
/* eslint-env browser */
import type { ArticleItem } from '@/types/models';

import { resolveAdapter } from '@/content/adapters';

const DEBUG = true;

function sendContent(items: ArticleItem[], title?: string) {
  if (DEBUG) console.log('[content] sending content', { count: items.length, title });
  chrome.runtime.sendMessage({
    type: 'wash-articles/content',
    payload: {
      sourceUrl: window.location.href,
      items,
      capturedAt: new Date().toISOString(),
      title,
    },
  });
}

function runExtraction() {
  try {
    const currentUrl = window.location.href;
    const adapter = resolveAdapter(currentUrl);
    const items = adapter(document, currentUrl);
    const title = document.querySelector('h1')?.textContent?.trim() || undefined;
    if (DEBUG) console.log('[content] extracted', { url: currentUrl, items: items.length, title });
    if (items.length > 0) {
      sendContent(items, title);
    }
  } catch (err) {
    // Silently ignore in content script to avoid user-facing errors
    console.error('content extraction error', err);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'wash-articles/run-extraction') {
    runExtraction();
    sendResponse({ ok: true, sourceUrl: window.location.href, capturedAt: new Date().toISOString() });
    return true;
  }
  return false;
});

// Auto-extract on load so popup可以立即显示概要
runExtraction();
