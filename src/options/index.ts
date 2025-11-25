import { MessageType } from '@/types/messages';

const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const statusEl = document.getElementById('status');

function setStatus(text: string, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.className = `status ${isError ? 'error' : 'success'}`;
}

async function loadSettings() {
  const resp = await chrome.runtime.sendMessage({ type: MessageType.GetSettings });
  if (resp?.settings) {
    const { wechatAppId, wechatAppSecret } = resp.settings as Record<string, string | undefined>;
    if (wechatAppId) $('appid').value = wechatAppId;
    if (wechatAppSecret) $('secret').value = wechatAppSecret;
  }
}

async function saveAndRefresh() {
  const appid = $('appid').value.trim();
  const secret = $('secret').value.trim();
  if (!appid || !secret) {
    setStatus('请填写 AppId 和 AppSecret', true);
    return;
  }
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
    setStatus(`刷新成功，access_token=${refreshResp.accessToken ?? ''}`);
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
