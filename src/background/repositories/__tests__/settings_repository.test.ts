import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SettingsRepository } from '../settings_repository';
import type { AppSettings } from '@/types/models';

class MemoryKV implements Record<string, any> {
  [key: string]: any;
}

class MemoryStorage {
  data = new MemoryKV();
  async getItem<T>(key: string): Promise<T | undefined> {
    return this.data[key];
  }
  async setItem<T>(key: string, value: T): Promise<void> {
    this.data[key] = value;
  }
}

describe('SettingsRepository', () => {
  let storage: MemoryStorage;
  const base: AppSettings = {
    wechatAppId: 'APPID',
    wechatAppSecret: 'SECRET',
  };

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  it('saves and loads settings', async () => {
    const fetcher = vi.fn();
    const repo = new SettingsRepository(storage as any, fetcher as any);
    await repo.save(base);
    const loaded = await repo.load();
    expect(loaded.wechatAppId).toBe('APPID');
  });

  it('returns cached token when not expired and not force refresh', async () => {
    const fetcher = vi.fn();
    const repo = new SettingsRepository(storage as any, fetcher as any);
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await repo.save({ ...base, wechatAccessToken: 'TOKEN1', wechatTokenExpiresAt: expires });
    const token = await repo.getValidAccessToken();
    expect(token).toBe('TOKEN1');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refreshes token when expired', async () => {
    const fetcher = vi.fn().mockResolvedValue({ access_token: 'NEWTOKEN', expires_in: 7200 });
    const repo = new SettingsRepository(storage as any, fetcher as any);
    const expired = new Date(Date.now() - 60 * 1000).toISOString();
    await repo.save({ ...base, wechatAccessToken: 'OLD', wechatTokenExpiresAt: expired });
    const token = await repo.getValidAccessToken();
    expect(token).toBe('NEWTOKEN');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('forces refresh when forceRefresh is true even if not expired', async () => {
    const fetcher = vi.fn().mockResolvedValue({ access_token: 'FORCED', expires_in: 7200 });
    const repo = new SettingsRepository(storage as any, fetcher as any);
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await repo.save({ ...base, wechatAccessToken: 'OLD', wechatTokenExpiresAt: expires });
    const token = await repo.getValidAccessToken({ forceRefresh: true });
    expect(token).toBe('FORCED');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('dedupes concurrent refresh requests', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue({ access_token: 'ONCE', expires_in: 7200 });
    const repo = new SettingsRepository(storage as any, fetcher as any);
    await repo.save(base);
    // No token stored -> triggers fetch
    const [a, b] = await Promise.all([repo.getValidAccessToken(), repo.getValidAccessToken()]);
    expect(a).toBe('ONCE');
    expect(b).toBe('ONCE');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('masks secrets when exposing to UI', async () => {
    const fetcher = vi.fn();
    const repo = new SettingsRepository(storage as any, fetcher as any);
    const masked = repo.maskSecrets({
      wechatAppId: 'APPID',
      wechatAppSecret: 'SECRET',
      wechatAccessToken: 'TOKENABC',
      geminiApiKey: 'GEM123456',
    });
    expect(masked.wechatAppSecret?.endsWith('CRET')).toBe(true);
    expect(masked.wechatAppSecret?.startsWith('***')).toBe(true);
    expect(masked.wechatAccessToken?.endsWith('C')).toBe(true);
    expect(masked.geminiApiKey?.endsWith('3456')).toBe(true);
  });
});
