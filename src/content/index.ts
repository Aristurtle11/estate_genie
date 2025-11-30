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

async function captureImageDataUrl(url: string) {
  if (!url) throw new Error('missing_image_url');
  const mimeType = inferMimeType(url);
  return new Promise<{
    ok: boolean;
    dataUrl?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  }>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 1;
        const h = img.naturalHeight || img.height || 1;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no_canvas_context');
        ctx.drawImage(img, 0, 0, w, h);
        let dataUrl: string;
        try {
          dataUrl = canvas.toDataURL(mimeType);
        } catch {
          dataUrl = canvas.toDataURL();
        }
        const sizeBytes = estimateDataUrlSize(dataUrl);
        resolve({ ok: true, dataUrl, mimeType, sizeBytes });
      } catch (err) {
        resolve({ ok: false, error: err instanceof Error ? err.message : 'capture_failed' });
      }
    };
    img.onerror = () => resolve({ ok: false, error: 'image_load_failed' });
    img.src = url;
  });
}

function inferMimeType(url: string) {
  if (url.match(/\.(jpe?g)(\?|#|$)/i)) return 'image/jpeg';
  if (url.match(/\.png(\?|#|$)/i)) return 'image/png';
  if (url.match(/\.webp(\?|#|$)/i)) return 'image/webp';
  if (url.match(/\.gif(\?|#|$)/i)) return 'image/gif';
  return 'image/png';
}

function estimateDataUrlSize(dataUrl: string) {
  const base64 = dataUrl.split(',')[1] || '';
  const padding = (base64.match(/=+$/) || [''])[0].length;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'wash-articles/run-extraction') {
    runExtraction();
    sendResponse({ ok: true, sourceUrl: window.location.href, capturedAt: new Date().toISOString() });
    return true;
  }
  if (msg?.type === 'wash-articles/capture-image') {
    captureImageDataUrl(msg.payload?.url as string)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }
  return false;
});

// Auto-extract on load so popup可以立即显示概要
runExtraction();
