/* eslint-env browser */
/* global setTimeout, alert */

import type { GeneratedTitleEntry, WorkflowContext, WorkflowStep } from '@/types/models';

import { MessageType } from '@/types/messages';

type State = {
  ctx: WorkflowContext | null;
  loading: boolean;
  pendingAction?: 'extract' | 'retry' | 'regenerate';
  pendingTitleIndex?: number;
  error?: string;
  originalTitle?: string | null;
};

const state: State = {
  ctx: null,
  loading: true,
  pendingAction: undefined,
  pendingTitleIndex: undefined,
  originalTitle: null,
};

let port: chrome.runtime.Port | null = null;
let elapsedTimer: number | null = null;

const $ = (id: string) => document.getElementById(id);

const STEP_ORDER: WorkflowStep[] = [
  'extracting',
  'preparing',
  'uploading',
  'formatting',
  'publishing',
  'complete',
];

const STEP_TEXT: Record<WorkflowStep, string> = {
  extracting: '提取',
  preparing: '整理',
  uploading: '上传',
  formatting: '排版',
  publishing: '发布',
  complete: '完成',
  unknown: '未知',
};

function createEmptySteps(): NonNullable<WorkflowContext['workflow']>['steps'] {
  return {
    extracting: { status: 'pending' },
    preparing: { status: 'pending' },
    uploading: { status: 'pending' },
    formatting: { status: 'pending' },
    publishing: { status: 'pending' },
    complete: { status: 'pending' },
    unknown: { status: 'pending' },
  };
}

function formatDate(value?: string) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

function setText(id: string, text: string) {
  const el = $(id);
  if (el) el.textContent = text;
}

function formatElapsedSeconds(seconds: number) {
  return `${Math.max(0, seconds)}秒`;
}

function getWorkflowElapsedSeconds(ctx: WorkflowContext | null) {
  const workflow = ctx?.workflow;
  if (!workflow?.startedAt) return null;
  const startedAt = new Date(workflow.startedAt).getTime();
  if (Number.isNaN(startedAt)) return null;

  const endAt =
    workflow.status === 'running'
      ? Date.now()
      : workflow.completedAt
        ? new Date(workflow.completedAt).getTime()
        : Date.now();

  if (Number.isNaN(endAt)) return null;
  return Math.max(0, Math.floor((endAt - startedAt) / 1000));
}

function syncElapsedTimer() {
  if (elapsedTimer !== null) {
    window.clearInterval(elapsedTimer);
    elapsedTimer = null;
  }

  if (state.ctx?.workflow?.status !== 'running' || !state.ctx.workflow.startedAt) {
    return;
  }

  elapsedTimer = window.setInterval(() => {
    renderSteps(state.ctx);
  }, 1000);
}

function renderStatusChip(status: WorkflowContext['workflow'] | undefined) {
  const chip = $('status-chip');
  if (!chip) return;
  const classList = ['pill'];
  const labelMap: Record<string, string> = {
    idle: '空闲',
    running: '处理中',
    success: '完成',
    error: '失败',
  };
  const s = status?.status ?? 'idle';
  classList.push(s === 'running' ? 'running' : s === 'success' ? 'done' : s === 'error' ? 'error' : 'idle');
  chip.className = classList.join(' ');
  chip.textContent = labelMap[s] ?? '空闲';
}

function renderSteps(ctx: WorkflowContext | null) {
  const container = $('steps');
  const label = $('step-label');
  const elapsed = $('step-elapsed');
  if (!container || !label || !elapsed) return;
  container.innerHTML = '';
  if (!ctx?.workflow) {
    label.textContent = '等待开始';
    elapsed.textContent = '';
    return;
  }
  const currentStep = ctx.workflow.currentStep ? STEP_TEXT[ctx.workflow.currentStep] : '';
  label.textContent = currentStep ? `当前：${currentStep}` : '处理中';
  const elapsedSeconds = getWorkflowElapsedSeconds(ctx);
  elapsed.textContent =
    elapsedSeconds === null
      ? ''
      : ctx.workflow.status === 'running'
        ? `已耗时：${formatElapsedSeconds(elapsedSeconds)}`
        : `耗时：${formatElapsedSeconds(elapsedSeconds)}`;
  STEP_ORDER.forEach((step) => {
    const pill = document.createElement('span');
    pill.className = 'pill';
    const status = ctx.workflow?.steps?.[step]?.status ?? 'pending';
    pill.classList.add(status === 'running' ? 'running' : status === 'done' ? 'done' : status === 'error' ? 'error' : 'idle');
    pill.textContent = STEP_TEXT[step];
    container.appendChild(pill);
  });
}

function renderErrorBar(ctx: WorkflowContext | null) {
  const bar = $('error-bar');
  if (!bar) return;
  const workflowError = ctx?.workflow?.error;
  const translationError = ctx?.translation?.status === 'error' ? ctx.translation.error : undefined;
  const titleError = ctx?.titleTask?.status === 'error' ? ctx.titleTask.error : undefined;
  const err = workflowError || translationError || titleError || state.error;
  if (err) {
    bar.textContent = err;
    bar.classList.remove('hidden');
  } else {
    bar.classList.add('hidden');
  }
}

function renderHeader(ctx: WorkflowContext | null) {
  if (!ctx) {
    setText('title-text', '(无标题)');
    setText('status', '未连接或不在支持页面');
    setText('source-url', '来源：—');
    setText('capture-time', '采集时间：—');
    setText('counts', '段落 0 · 小标题 0 · 图片 0');
    renderStatusChip(undefined);
    return;
  }
  const headerTitle = state.originalTitle || ctx.title || '(无标题)';
  setText('title-text', headerTitle);
  const wf = ctx.workflow;
  setText('status', wf?.message || (wf?.status === 'running' ? '处理中…' : wf?.status ?? '空闲'));
  setText('source-url', ctx.sourceUrl ? `来源：${ctx.sourceUrl}` : '来源：—');
  setText('capture-time', ctx.capturedAt ? `采集时间：${formatDate(ctx.capturedAt)}` : '采集时间：—');
  const c = ctx.counts || { paragraphs: 0, headings: 0, images: 0 };
  setText('counts', `段落 ${c.paragraphs} · 小标题 ${c.headings} · 图片 ${c.images}`);
  renderStatusChip(wf);
}

function renderTitle(ctx: WorkflowContext | null) {
  const list = $('title-list');
  const statusEl = $('title-status');
  const copyBtn = $('btn-copy-title') as HTMLButtonElement | null;
  const regenBtn = $('btn-regenerate') as HTMLButtonElement | null;
  if (!list || !statusEl || !copyBtn || !regenBtn) return;
  const t = ctx?.titleTask;
  const generatedTitles: GeneratedTitleEntry[] =
    ctx?.generatedTitles?.length
      ? ctx.generatedTitles
      : t?.text
        ? [{
          text: t.text,
          createdAt: t.updatedAt,
          source: 'initial',
        }]
        : [];
  const activeIndex = generatedTitles.length
    ? Math.min(
      Math.max(ctx?.activeGeneratedTitleIndex ?? (generatedTitles.length - 1), 0),
      generatedTitles.length - 1
    )
    : -1;

  if (!generatedTitles.length) {
    list.innerHTML = '';
    statusEl.textContent = state.pendingAction === 'extract' ? '标题生成中…' : '尚未生成';
    copyBtn.disabled = true;
    regenBtn.disabled = state.loading || state.pendingAction === 'regenerate';
    return;
  }

  if (t?.status === 'working' || state.pendingAction === 'regenerate') statusEl.textContent = '标题生成中…';
  else if (t?.status === 'error') statusEl.textContent = `标题生成失败：${t.error ?? '未知错误'}`;
  else if (t?.warning) statusEl.textContent = `已生成（提示：${t.warning}）`;
  else statusEl.textContent = `已生成 ${generatedTitles.length} 条标题`;

  list.innerHTML = '';
  generatedTitles.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'title-card';
    card.dataset.titleCard = 'true';
    if (index === activeIndex) card.dataset.activeTitle = 'true';

    const head = document.createElement('div');
    head.className = 'title-card-head';

    const meta = document.createElement('div');
    meta.className = 'title-card-meta';
    const label = document.createElement('span');
    label.textContent = item.source === 'initial' ? '首次生成' : `再生标题 ${index}`;
    meta.appendChild(label);
    if (index === activeIndex) {
      const current = document.createElement('span');
      current.className = 'pill running';
      current.textContent = '当前使用';
      meta.appendChild(current);
    }
    head.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'title-card-actions';

    const itemCopyBtn = document.createElement('button');
    itemCopyBtn.className = 'ghost sm';
    itemCopyBtn.textContent = '复制';
    itemCopyBtn.dataset.copyTitle = item.text;
    itemCopyBtn.disabled = t?.status === 'working';
    itemCopyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(item.text);
    });
    actions.appendChild(itemCopyBtn);

    const setCurrentBtn = document.createElement('button');
    const isCurrent = index === activeIndex;
    const isSelecting = state.pendingTitleIndex === index;
    setCurrentBtn.className = isCurrent ? 'secondary sm' : 'primary sm';
    setCurrentBtn.textContent = isCurrent ? '当前使用' : (isSelecting ? '切换中…' : '设为当前');
    setCurrentBtn.disabled = isCurrent || isSelecting || t?.status === 'working' || state.pendingAction === 'regenerate';
    setCurrentBtn.dataset.setCurrent = String(index);
    setCurrentBtn.addEventListener('click', async () => {
      state.pendingTitleIndex = index;
      if (state.ctx) {
        state.ctx = {
          ...state.ctx,
          title: item.text,
          activeGeneratedTitleIndex: index,
          titleTask: state.ctx.titleTask
            ? {
              ...state.ctx.titleTask,
              status: 'done',
              text: item.text,
              updatedAt: new Date().toISOString(),
            }
            : undefined,
        };
      }
      renderAll();
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        await chrome.runtime.sendMessage({
          type: MessageType.SelectGeneratedTitle,
          payload: { tabId: tab?.id, index },
        });
      } catch (err) {
        state.error = (err as Error)?.message ?? String(err);
      } finally {
        state.pendingTitleIndex = undefined;
        renderAll();
      }
    });
    actions.appendChild(setCurrentBtn);

    const text = document.createElement('div');
    text.className = 'title-card-text';
    text.dataset.titleText = 'true';
    text.textContent = item.text;

    card.appendChild(head);
    card.appendChild(text);
    card.appendChild(actions);
    list.appendChild(card);
  });

  const currentTitle = activeIndex >= 0 ? generatedTitles[activeIndex]?.text ?? '' : '';
  copyBtn.disabled = !currentTitle.trim() || t?.status === 'working';
  regenBtn.disabled = state.loading || state.pendingAction === 'regenerate' || t?.status === 'working';
}

function applyPreparingFeedback() {
  if (!state.ctx) return;
  const now = new Date().toISOString();
  const workflow = state.ctx.workflow;
  const steps = workflow?.steps ? { ...workflow.steps } : createEmptySteps();
  steps.extracting = { ...(steps.extracting ?? { status: 'done' }), status: 'done', updatedAt: now };
  steps.preparing = { ...(steps.preparing ?? { status: 'running' }), status: 'running', updatedAt: now };
  steps.uploading = { ...(steps.uploading ?? { status: 'pending' }), status: 'pending' };
  steps.formatting = { ...(steps.formatting ?? { status: 'pending' }), status: 'pending' };
  steps.publishing = { ...(steps.publishing ?? { status: 'pending' }), status: 'pending' };
  steps.complete = { ...(steps.complete ?? { status: 'pending' }), status: 'pending' };

  state.ctx = {
    ...state.ctx,
    translation: {
      status: 'working',
      text: state.ctx.translation?.text ?? '',
      updatedAt: now,
    },
    titleTask: {
      status: 'working',
      text: state.ctx.titleTask?.text ?? state.ctx.title ?? '',
      updatedAt: now,
    },
    workflow: {
      status: 'running',
      currentStep: 'preparing',
      steps,
      startedAt: workflow?.startedAt ?? now,
      completedAt: undefined,
      error: undefined,
      message: '正文整理与标题生成中…',
    },
  };
}

function renderTranslation(ctx: WorkflowContext | null) {
  const statusEl = $('translation-status');
  const textEl = $('translation-text') as HTMLTextAreaElement | null;
  if (!statusEl || !textEl) return;
  const tr = ctx?.translation;
  if (!tr) {
    statusEl.textContent = '尚未开始';
    textEl.value = '';
    return;
  }
  if (tr.status === 'working') statusEl.textContent = '正文整理中…';
  else if (tr.status === 'error') statusEl.textContent = `整理失败：${tr.error ?? '未知错误'}`;
  else statusEl.textContent = tr.updatedAt ? `整理完成：${formatDate(tr.updatedAt)}` : '整理完成';
  textEl.value = tr.text || '';
}

function renderFormatted(ctx: WorkflowContext | null) {
  const statusEl = $('formatted-status');
  const preview = $('formatted-preview');
  const copyHtml = $('btn-copy-html') as HTMLButtonElement | null;
  const copyMd = $('btn-copy-md') as HTMLButtonElement | null;
  const dlHtml = $('btn-download-html') as HTMLButtonElement | null;
  const dlMd = $('btn-download-md') as HTMLButtonElement | null;
  const grid = $('image-grid');
  if (!statusEl || !preview || !copyHtml || !copyMd || !dlHtml || !dlMd || !grid) return;
  const formatted = ctx?.formatted;
  if (!formatted || !formatted.html) {
    statusEl.textContent = ctx?.translation?.status === 'working' ? '等待正文整理完成' : '暂无排版结果';
    preview.innerHTML = '暂无排版结果';
    copyHtml.disabled = true;
    copyMd.disabled = true;
    dlHtml.disabled = true;
    dlMd.disabled = true;
  } else {
    statusEl.textContent = formatted.updatedAt ? `排版完成：${formatDate(formatted.updatedAt)}` : '排版完成';
    preview.innerHTML = formatted.html;
    copyHtml.disabled = false;
    dlHtml.disabled = false;
    copyMd.disabled = !formatted.markdown;
    dlMd.disabled = !formatted.markdown;
  }
  // images
  grid.innerHTML = '';
  const images = ctx?.wechatUploads?.length ? ctx.wechatUploads : ctx?.cachedImages ?? [];
  images.forEach((img) => {
    const box = document.createElement('div');
    box.className = 'img-box';
    const src = img.remoteUrl || img.dataUrl || img.localSrc || img.url;
    if (img.error) {
      const span = document.createElement('div');
      span.className = 'error';
      span.textContent = '失败';
      box.appendChild(span);
    } else if (src) {
      const imageEl = document.createElement('img');
      imageEl.src = src;
      imageEl.alt = img.alt ?? '';
      box.appendChild(imageEl);
    }
    grid.appendChild(box);
  });
}

function renderButtons(ctx: WorkflowContext | null) {
  const extract = $('btn-extract') as HTMLButtonElement | null;
  const retry = $('btn-retry') as HTMLButtonElement | null;
  const exportBtn = $('btn-export') as HTMLButtonElement | null;
  const regen = $('btn-regenerate') as HTMLButtonElement | null;
  if (!extract || !retry || !exportBtn) return;
  const running =
    ctx?.workflow?.status === 'running' ||
    state.loading ||
    state.pendingAction === 'extract' ||
    state.pendingAction === 'retry';
  extract.disabled = running;
  extract.textContent = running ? '提取中…' : '提取';
  extract.classList.toggle('is-busy', running);
  retry.disabled = state.loading || Boolean(state.pendingAction);
  exportBtn.disabled = !ctx || state.loading || Boolean(state.pendingAction) || ctx?.workflow?.status === 'running';
  if (regen) {
    const titleBusy = ctx?.titleTask?.status === 'working' || state.pendingAction === 'regenerate';
    regen.classList.toggle('is-busy', Boolean(titleBusy));
    regen.textContent = titleBusy ? '再生中…' : '再生';
  }
}

function renderAll() {
  renderHeader(state.ctx);
  renderSteps(state.ctx);
  renderErrorBar(state.ctx);
  renderTitle(state.ctx);
  renderTranslation(state.ctx);
  renderFormatted(state.ctx);
  renderButtons(state.ctx);
  syncElapsedTimer();
}

function handleMessage(msg: any) {
  if (!msg?.type) return;
  switch (msg.type) {
    case MessageType.ContentUpdated:
    case MessageType.TranslationUpdated:
    case MessageType.FormattedUpdated: {
      const payload = (msg.payload as { payload: WorkflowContext }).payload ?? msg.payload?.payload;
      if (payload) {
        state.ctx = payload;
        if (!state.originalTitle && payload.title) {
          state.originalTitle = payload.title;
        }
        state.loading = false;
        state.pendingAction = undefined;
        state.pendingTitleIndex = undefined;
        state.error = undefined;
        renderAll();
      }
      break;
    }
    case MessageType.SettingsUpdated: {
      // no-op for now
      break;
    }
    default:
      break;
  }
}

function connectPort() {
  port = chrome.runtime.connect({ name: 'wash-articles' });
  port.onMessage.addListener(handleMessage);
  port.onDisconnect.addListener(() => {
    port = null;
    setTimeout(() => {
      if (!port) connectPort();
    }, 500);
  });
}

async function requestState() {
  try {
    // 先获取当前活动 tab 的 ID，因为 popup 的 sender 没有 tab 信息
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tab?.id;
    if (!tabId) {
      state.error = '无法获取当前标签页';
      return;
    }
    await chrome.runtime.sendMessage({ type: MessageType.RequestState, payload: { tabId } });
    const resp = await chrome.runtime.sendMessage({ type: MessageType.GetContent, payload: { tabId } });
    if (resp?.payload) {
      const ctx = resp.payload as WorkflowContext;
      // 直接使用从 background 获取的 context
      // Background 的 ContentCaptured 处理器已经在 URL 变化时清除了旧数据
      state.ctx = ctx;
      if (!state.originalTitle && ctx.title) {
        state.originalTitle = ctx.title;
      }
      if (state.pendingAction === 'extract') {
        applyPreparingFeedback();
      }
      state.error = undefined;
    }
  } catch (err) {
    state.error = (err as Error)?.message ?? String(err);
  } finally {
    state.loading = false;
    renderAll();
  }
}

function bindActions() {
  const extract = $('btn-extract');
  const retry = $('btn-retry');
  const regen = $('btn-regenerate');
  const copyTitle = $('btn-copy-title');
  const copyHtml = $('btn-copy-html');
  const copyMd = $('btn-copy-md');
  const dlHtml = $('btn-download-html');
  const dlMd = $('btn-download-md');
  const exportBtn = $('btn-export');
  const optionsBtn = $('btn-options');

  extract?.addEventListener('click', async () => {
    state.pendingAction = 'extract';
    state.error = undefined;
    applyPreparingFeedback();
    renderAll();
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.runtime.sendMessage({ type: MessageType.RunExtraction, payload: { tabId: tab?.id } });
    } catch (err) {
      state.error = (err as Error)?.message ?? String(err);
      state.pendingAction = undefined;
      renderAll();
    }
  });

  retry?.addEventListener('click', async () => {
    state.pendingAction = 'retry';
    renderAll();
    try {
      await chrome.runtime.sendMessage({ type: MessageType.RetryWorkflow });
    } catch (err) {
      state.error = (err as Error)?.message ?? String(err);
      state.pendingAction = undefined;
      renderAll();
    }
  });

  regen?.addEventListener('click', async () => {
    state.pendingAction = 'regenerate';
    if (state.ctx?.titleTask) {
      state.ctx = {
        ...state.ctx,
        titleTask: {
          ...state.ctx.titleTask,
          status: 'working',
          updatedAt: new Date().toISOString(),
        },
      };
    }
    renderAll();
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.runtime.sendMessage({ type: MessageType.RegenerateTitle, payload: { tabId: tab?.id } });
    } catch (err) {
      state.error = (err as Error)?.message ?? String(err);
      state.pendingAction = undefined;
      renderAll();
    } finally {
      if (state.pendingAction === 'regenerate') {
        state.pendingAction = undefined;
        renderAll();
      }
    }
  });

  copyTitle?.addEventListener('click', async () => {
    const titles = state.ctx?.generatedTitles;
    const activeIndex = titles?.length
      ? Math.min(
        Math.max(state.ctx?.activeGeneratedTitleIndex ?? (titles.length - 1), 0),
        titles.length - 1
      )
      : -1;
    const latestTitle =
      titles?.length
        ? titles[activeIndex]?.text
        : state.ctx?.titleTask?.text ?? state.ctx?.title ?? '';
    if (!latestTitle?.trim()) return;
    await navigator.clipboard.writeText(latestTitle.trim());
  });

  copyHtml?.addEventListener('click', async () => {
    const html = state.ctx?.formatted?.html;
    if (!html) return;
    await navigator.clipboard.writeText(html);
  });

  copyMd?.addEventListener('click', async () => {
    const md = state.ctx?.formatted?.markdown;
    if (!md) return;
    await navigator.clipboard.writeText(md);
  });

  dlHtml?.addEventListener('click', () => triggerDownload('html'));
  dlMd?.addEventListener('click', () => triggerDownload('markdown'));

  exportBtn?.addEventListener('click', () => {
    const src = state.ctx?.sourceUrl;
    if (!src) return;
    chrome.runtime.sendMessage({ type: MessageType.ExportEntry, payload: { sourceUrl: src, format: 'json' } });
  });

  optionsBtn?.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });
}

function triggerDownload(format: 'html' | 'markdown') {
  const src = state.ctx?.sourceUrl;
  if (!src) return alert('暂无可导出的页面数据');
  chrome.runtime.sendMessage(
    { type: MessageType.DownloadFormatted, payload: { sourceUrl: src, format } },
    (response) => {
      if (chrome.runtime.lastError) {
        alert(`导出失败：${chrome.runtime.lastError.message}`);
        return;
      }
      if (!response?.ok) {
        alert(`导出失败：${response?.error ?? '未知错误'}`);
      }
    },
  );
}

function init() {
  bindActions();
  connectPort();
  requestState();
}

document.addEventListener('DOMContentLoaded', init);
