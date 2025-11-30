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
  const g = $txt('gemini-updated');
  if (g) g.textContent = formatLocal(settings.geminiUpdatedAt);
};

async function loadSettings() {
  const resp = await chrome.runtime.sendMessage({ type: MessageType.GetSettings });
  if (resp?.settings) {
    const s = resp.settings as SanitizedSettings & {
      wechatAppId?: string;
      wechatAppSecret?: string;
      geminiApiKey?: string;
      geminiModel?: string;
    };
    if (s.wechatAppId) $input('appid').value = s.wechatAppId;
    if (s.wechatAppSecret) $input('secret').value = s.wechatAppSecret;
    // 遮罩值不能当成真实值回写，否则保存时会覆盖掉真 Key
    $input('gemini-key').value = '';
    if (s.geminiModel) $input('gemini-model').value = s.geminiModel;
    showTokenMeta(s);
  }
}

async function saveWeChatAndRefresh() {
  const appid = $input('appid').value.trim();
  const secret = $input('secret').value.trim();
  const geminiKey = $input('gemini-key').value.trim();
  const geminiModel = $input('gemini-model').value;
  if (!appid || !secret) {
    setStatus('请填写 AppId 和 AppSecret', true);
    return;
  }
  if (!geminiKey) {
    setStatus('请填写 Gemini API Key', true);
    return;
  }

  setStatus('保存中...');
  const saveResp = await chrome.runtime.sendMessage({
    type: MessageType.SaveSettings,
    payload: { wechatAppId: appid, wechatAppSecret: secret, geminiApiKey: geminiKey, geminiModel },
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
  saveWeChatAndRefresh().catch((err) => setStatus(`异常：${err?.message ?? err}`, true));
});

document.getElementById('save-gemini-btn')?.addEventListener('click', () => {
  const geminiKey = $input('gemini-key').value.trim();
  const geminiModel = $input('gemini-model').value;
  // 允许只改模型不改 key：如果输入框为空，则不覆盖原有 key
  if (!geminiKey && !geminiModel) {
    setStatus('请填写 Gemini API Key 或选择模型', true);
    return;
  }
  const payload: Record<string, unknown> = { geminiModel };
  if (geminiKey) payload.geminiApiKey = geminiKey;

  setStatus('保存 Gemini 配置中...');
  chrome.runtime
    .sendMessage({ type: MessageType.SaveSettings, payload })
    .then((resp) => {
      if (!resp?.ok) {
        setStatus(`保存失败：${resp?.error ?? 'unknown'}`, true);
        return;
      }
      setStatus('Gemini 配置已保存');
      loadSettings().catch(() => undefined);
    })
    .catch((err) => setStatus(`异常：${err?.message ?? err}`, true));
});

loadSettings().catch(() => {
  /* ignore load failure */
});
