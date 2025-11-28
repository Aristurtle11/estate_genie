/** @vitest-environment jsdom */
/* global window, globalThis, HTMLSelectElement */

import { beforeEach, describe, expect, it, vi } from 'vitest';

type ChromeMock = {
  runtime: { sendMessage: ReturnType<typeof vi.fn> };
};

const createDom = () => {
  document.body.innerHTML = `
    <div>
      <input id="appid" />
      <input id="secret" />
      <input id="gemini-key" />
      <select id="gemini-model">
        <option value="gemini-2.5-pro">gemini-2.5-pro</option>
        <option value="gemini-2.5-flash">gemini-2.5-flash</option>
      </select>
      <button id="save-btn">save</button>
      <div id="status"></div>
      <span id="token-info"></span>
      <span id="token-expire"></span>
      <span id="gemini-updated"></span>
    </div>
  `;
};

describe('options page', () => {
  beforeEach(() => {
    vi.resetModules();
    createDom();
    // default chrome mock
    const g = globalThis as typeof globalThis & { chrome: ChromeMock };
    g.chrome = {
      runtime: {
        sendMessage: vi.fn().mockResolvedValue({ settings: {} }),
      },
    };
  });

  it('shows validation error when fields are empty', async () => {
    await import('../index');
    document.getElementById('save-btn')?.dispatchEvent(new window.Event('click'));
    await Promise.resolve();
    const status = document.getElementById('status')!;
    expect(status.textContent).toContain('请填写');
    expect(status.className).toContain('error');
  });

  it('saves and refreshes token when inputs provided', async () => {
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ settings: {} }) // loadSettings
      .mockResolvedValueOnce({ ok: true }) // save
      .mockResolvedValueOnce({ ok: true, accessToken: 'tok' }) // refresh
      .mockResolvedValue({ settings: { wechatUpdatedAt: '2025-11-28T00:00:00Z', wechatTokenExpiresAt: '2025-11-29T00:00:00Z' } }); // reload
    (globalThis as typeof globalThis & { chrome: ChromeMock }).chrome.runtime.sendMessage = sendMessage;

    await import('../index');
    (document.getElementById('appid') as HTMLInputElement).value = 'id';
    (document.getElementById('secret') as HTMLInputElement).value = 'sec';
    (document.getElementById('gemini-key') as HTMLInputElement).value = 'gk';
    (document.getElementById('gemini-model') as unknown as HTMLSelectElement).value = 'gemini-2.5-pro';
    document.getElementById('save-btn')?.dispatchEvent(new window.Event('click'));

    // wait for async chain
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: expect.stringContaining('save-settings'),
        payload: {
          wechatAppId: 'id',
          wechatAppSecret: 'sec',
          geminiApiKey: 'gk',
          geminiModel: 'gemini-2.5-pro',
        },
      })
    );
    const status = document.getElementById('status')!;
    expect(status.textContent).toContain('刷新成功');
  });
});
