import { IKeyValueStorage } from './settings_repository';

// Chrome storage adapter for MV3 service worker context.
export const chromeStorageAdapter: IKeyValueStorage = {
  async getItem<T>(key: string): Promise<T | undefined> {
    const res = await chrome.storage.sync.get(key);
    return res[key] as T | undefined;
  },
  async setItem<T>(key: string, value: T): Promise<void> {
    await chrome.storage.sync.set({ [key]: value });
  },
};
