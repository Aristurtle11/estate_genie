import type { ArticleItem, ImageAsset } from '@/types/models';
import type { IMemoryStore } from '@/background/repositories/memory_store';

export class ImageCache {
  constructor(private readonly store: IMemoryStore) {}

  /**
   * Initialize cache from extracted ArticleItems.
   */
  setFromItems(tabId: number, items: ArticleItem[]): ImageAsset[] {
    const images = items.filter((i): i is Extract<ArticleItem, { kind: 'image' }> => i.kind === 'image');
    const normalized = this.normalize(images.map((img) => ({ ...img })));
    this.store.updateContext(tabId, { cachedImages: normalized });
    return normalized;
  }

  /**
   * Merge uploaded info (remoteUrl/mediaId/localSrc) back to cache.
   */
  mergeUploads(tabId: number, uploads: ImageAsset[]): ImageAsset[] {
    const existing = this.get(tabId);
    const byUrl = new Map(existing.map((img) => [img.url, img]));
    const bySeq = new Map(existing.map((img) => [img.sequence, img]));

    uploads.forEach((u) => {
      const target = byUrl.get(u.url) ?? bySeq.get(u.sequence);
      if (target) {
        Object.assign(target, u);
      } else {
        existing.push(u);
      }
    });

    const merged = this.normalize(existing);
    this.store.updateContext(tabId, { cachedImages: merged });
    return merged;
  }

  get(tabId: number): ImageAsset[] {
    return this.store.getContext(tabId)?.cachedImages ?? [];
  }

  /**
   * Deduplicate by url (preferred) then sequence; reassign sequence 1..n by current order.
   */
  private normalize(list: ImageAsset[]): ImageAsset[] {
    const seenUrl = new Set<string>();
    const seenSeq = new Set<number>();
    const out: ImageAsset[] = [];
    list.forEach((img) => {
      if (img.url && seenUrl.has(img.url)) return;
      if (seenSeq.has(img.sequence)) return;
      out.push({ ...img });
      if (img.url) seenUrl.add(img.url);
      seenSeq.add(img.sequence);
    });
    return out.map((img, idx) => ({ ...img, sequence: idx + 1 }));
  }
}
