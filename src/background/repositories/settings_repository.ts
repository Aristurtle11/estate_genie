import { AppSettings } from '@/types/models';

export interface IKeyValueStorage {
  getItem<T>(key: string): Promise<T | undefined>;
  setItem<T>(key: string, value: T): Promise<void>;
}

export interface ISettingsRepository {
  load(): Promise<AppSettings>;
  save(settings: Partial<AppSettings>): Promise<void>;
  getValidAccessToken(options?: { forceRefresh?: boolean }): Promise<string | null>;
  maskSecrets(settings: AppSettings): AppSettings;
  refreshAccessToken(forceRefresh?: boolean): Promise<string | null>;
}

export interface TokenFetcher {
  (params: { appid: string; secret: string; force_refresh?: boolean }): Promise<{
    access_token: string;
    expires_in: number; // seconds
    errcode?: number;
    errmsg?: string;
  }>;
}

const STORAGE_KEY = 'wash_articles_settings';
const MASK = (v: string) => {
  const visible = v.slice(-4);
  const hidden = '*'.repeat(Math.max(4, v.length - 4));
  return `${hidden}${visible}`;
};

export class SettingsRepository implements ISettingsRepository {
  private refreshPromise: Promise<string | null> | null = null;

  constructor(
    private readonly storage: IKeyValueStorage,
    private readonly fetchToken: TokenFetcher
  ) {}

  async load(): Promise<AppSettings> {
    const data = await this.storage.getItem<AppSettings>(STORAGE_KEY);
    return data ?? {};
  }

  async save(settings: Partial<AppSettings>): Promise<void> {
    const current = await this.load();
    const merged = { ...current, ...settings, updatedAt: new Date().toISOString() };
    await this.storage.setItem(STORAGE_KEY, merged);
  }

  maskSecrets(settings: AppSettings): AppSettings {
    const masked: AppSettings = { ...settings };
    if (masked.wechatAppSecret) masked.wechatAppSecret = MASK(masked.wechatAppSecret);
    if (masked.wechatAccessToken) masked.wechatAccessToken = MASK(masked.wechatAccessToken);
    if (masked.geminiApiKey) masked.geminiApiKey = MASK(masked.geminiApiKey);
    return masked;
  }

  async getValidAccessToken(options?: { forceRefresh?: boolean }): Promise<string | null> {
    const force = options?.forceRefresh ?? false;
    const current = await this.load();
    const now = Date.now();
    const notExpired =
      current.wechatAccessToken &&
      current.wechatTokenExpiresAt &&
      new Date(current.wechatTokenExpiresAt).getTime() > now + 60_000; // 1 min buffer

    if (!force && notExpired) {
      return current.wechatAccessToken!;
    }

    if (this.refreshPromise) return this.refreshPromise;

    const promise = this.refresh(current, force)
      .catch(() => null)
      .finally(() => {
        this.refreshPromise = null;
      });
    this.refreshPromise = promise;
    const result = await promise;
    return result;
  }

  async refreshAccessToken(forceRefresh = false): Promise<string | null> {
    return this.getValidAccessToken({ forceRefresh });
  }

  private async refresh(settings: AppSettings, forceRefresh: boolean): Promise<string | null> {
    if (!settings.wechatAppId || !settings.wechatAppSecret) return null;
    const res = await this.fetchToken({
      appid: settings.wechatAppId,
      secret: settings.wechatAppSecret,
      force_refresh: forceRefresh,
    });
    if (!res.access_token) {
      throw new Error(res.errmsg ?? 'token fetch failed');
    }
    const expiresAt = new Date(Date.now() + res.expires_in * 1000).toISOString();
    await this.save({
      wechatAccessToken: res.access_token,
      wechatTokenExpiresAt: expiresAt,
      wechatUpdatedAt: new Date().toISOString(),
    });
    return res.access_token;
  }
}
