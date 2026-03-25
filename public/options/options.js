/**
 * Simplified Options page script
 * Only handles Gemini configuration since WeChat uses cloud proxy (no credentials needed).
 */

const MessageType = {
    GetSettings: 'wash-articles/get-settings',
    SaveSettings: 'wash-articles/save-settings',
};

const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite-preview';
const LEGACY_MODEL_MAP = {
    'gemini-3-flash-preview': DEFAULT_GEMINI_MODEL,
};

const $input = (id) => document.getElementById(id);
const $txt = (id) => document.getElementById(id);
const statusEl = document.getElementById('status');

const setStatus = (text, isError = false) => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = `status ${isError ? 'error' : 'success'}`;
};

const formatLocal = (iso) => {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString();
};

async function loadSettings() {
    try {
        const resp = await chrome.runtime.sendMessage({ type: MessageType.GetSettings });
        if (resp?.settings) {
            const s = resp.settings;
            // Don't fill in masked API key
            $input('gemini-key').value = '';
            const normalizedModel = LEGACY_MODEL_MAP[s.geminiModel] || s.geminiModel || DEFAULT_GEMINI_MODEL;
            $input('gemini-model').value = normalizedModel;
            const g = $txt('gemini-updated');
            if (g) g.textContent = formatLocal(s.geminiUpdatedAt);
        }
    } catch (err) {
        console.error('[options] load settings failed', err);
    }
}

document.getElementById('save-gemini-btn')?.addEventListener('click', () => {
    const geminiKey = $input('gemini-key').value.trim();
    const geminiModel = $input('gemini-model').value;

    if (!geminiKey && !geminiModel) {
        setStatus('请填写 Gemini API Key 或选择模型', true);
        return;
    }

    const payload = { geminiModel };
    if (geminiKey) payload.geminiApiKey = geminiKey;

    setStatus('保存中...');
    chrome.runtime
        .sendMessage({ type: MessageType.SaveSettings, payload })
        .then((resp) => {
            if (!resp?.ok) {
                setStatus(`保存失败：${resp?.error ?? 'unknown'}`, true);
                return;
            }
            setStatus('Gemini 配置已保存');
            loadSettings();
        })
        .catch((err) => setStatus(`异常：${err?.message ?? err}`, true));
});

loadSettings();
