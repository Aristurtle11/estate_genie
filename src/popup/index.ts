/* eslint-env browser */
/* global setTimeout, alert, console */

import type { WorkflowContext } from '@/types/models';

import { MessageType } from '@/types/messages';

type State = {
  ctx: WorkflowContext | null;
  loading: boolean;
  error?: string;
};

const state: State = {
  ctx: null,
  loading: true,
};

let port: chrome.runtime.Port | null = null;

const $ = (id: string) => document.getElementById(id);

function render() {
  const titleEl = $('title-text');
  const statusEl = $('status');
  const countsEl = $('counts');
  const stepEl = $('step');
  const errorEl = $('error');
  const loadingEl = $('loading');

  if (!titleEl || !statusEl || !countsEl || !stepEl || !errorEl || !loadingEl) return;

  loadingEl.style.display = state.loading ? 'block' : 'none';

  if (state.error) {
    errorEl.textContent = state.error;
    errorEl.style.display = 'block';
  } else {
    errorEl.style.display = 'none';
  }

  if (!state.ctx) {
    titleEl.textContent = '暂无内容';
    statusEl.textContent = '未连接或不在支持页面';
    countsEl.textContent = '';
    stepEl.textContent = '';
    return;
  }

  const ctx = state.ctx;
  titleEl.textContent = ctx.title || '(无标题)';
  statusEl.textContent = ctx.workflow?.status ?? 'idle';
  countsEl.textContent = `段落: ${ctx.counts.paragraphs} | 图片: ${ctx.counts.images} | 小标题: ${ctx.counts.headings}`;
  stepEl.textContent = `当前步骤: ${ctx.workflow?.currentStep ?? 'unknown'}`;
}

function handleMessage(msg: unknown) {
  if (!msg?.type) return;
  if (typeof console !== 'undefined') console.log('[popup] recv', msg.type, msg.payload);
  switch (msg.type) {
    case MessageType.ContentUpdated:
    case MessageType.TranslationUpdated:
      state.ctx = (msg.payload as { payload: WorkflowContext }).payload;
      state.loading = false;
      render();
      break;
    default:
      break;
  }
}

function connectPort() {
  port = chrome.runtime.connect({ name: 'wash-articles' });
  port.onMessage.addListener(handleMessage);
  port.onDisconnect.addListener(() => {
    port = null;
    // try once to reconnect
    setTimeout(() => {
      if (!port) connectPort();
    }, 500);
  });
}

async function init() {
  connectPort();
  state.loading = true;
  render();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab?.id;
  await chrome.runtime.sendMessage({
    type: MessageType.RequestState,
    payload: { tabId },
  });
}

function bindActions() {
  $('btn-extract')?.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tab?.id;
    state.loading = true;
    render();
    chrome.runtime
      .sendMessage({ type: MessageType.RunExtraction, payload: { tabId } })
      .catch((err) => {
        state.error = err?.message ?? String(err);
        state.loading = false;
        render();
      });
  });
  $('btn-retry')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: MessageType.RetryWorkflow }).catch(() => {
      /* ignore */
    });
  });
  $('btn-regenerate')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: MessageType.RegenerateTitle }).catch(() => {
      /* ignore */
    });
  });
  $('btn-export')?.addEventListener('click', () => {
    alert('导出功能后续接线');
  });
  $('btn-options')?.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  bindActions();
  init().catch((err) => {
    state.error = err?.message ?? String(err);
    state.loading = false;
    render();
  });
});
