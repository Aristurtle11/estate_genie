import type { SanitizedSettings } from '@/types/models';

import { MessageType } from '@/types/messages';

const $input = (id: string) => document.getElementById(id) as HTMLInputElement;
const $txt = (id: string) => document.getElementById(id) as HTMLElement | null;
const statusEl = document.getElementById('status');

const setStatus = (text: string, isError = false) => {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.className = `status ${isError ? 'error' : 'success'}`;
};

const formatLocal = (iso?: string) => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString();
};

const showTokenMeta = (settings: SanitizedSettings) => {
  const info = $txt('token-info');
  const exp = $txt('token-expire');
  if (info) info.textContent = formatLocal(settings.wechatUpdatedAt);
  if (exp) exp.textContent = formatLocal(settings.wechatTokenExpiresAt);
};

async function loadSettings() {
  const resp = await chrome.runtime.sendMessage({ type: MessageType.GetSettings });
  if (resp?.settings) {
    const s = resp.settings as SanitizedSettings & { wechatAppId?: string; wechatAppSecret?: string };
    if (s.wechatAppId) $input('appid').value = s.wechatAppId;
    if (s.wechatAppSecret) $input('secret').value = s.wechatAppSecret;
    showTokenMeta(s);
  }
}

async function saveAndRefresh() {
  const appid = $input('appid').value.trim();
  const secret = $input('secret').value.trim();
  if (!appid || !secret) {
    setStatus('请填写 AppId 和 AppSecret', true);
    return;
  }
  setStatus('保存中...');
  const saveResp = await chrome.runtime.sendMessage({
    type: MessageType.SaveSettings,
    payload: { wechatAppId: appid, wechatAppSecret: secret },
  });
  if (!saveResp?.ok) {
    setStatus(`保存失败：${saveResp?.error ?? 'unknown'}`, true);
    return;
  }
  setStatus('保存成功，正在刷新 token...');
  const refreshResp = await chrome.runtime.sendMessage({
    type: MessageType.RefreshWeChatToken,
    payload: { forceRefresh: true },
  });
  if (refreshResp?.ok) {
    setStatus('刷新成功，Token 已更新');
    // 再拉一次设置显示时间
    await loadSettings();
  } else {
    setStatus(`刷新失败：${refreshResp?.error ?? 'unknown'}`, true);
  }
}

document.getElementById('save-btn')?.addEventListener('click', () => {
  saveAndRefresh().catch((err) => setStatus(`异常：${err?.message ?? err}`, true));
});

loadSettings().catch(() => {
  /* ignore load failure */
});
