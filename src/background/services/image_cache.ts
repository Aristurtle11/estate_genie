import type { ArticleItem, ImageAsset } from '@/types/models';
import type { IMemoryStore } from '@/background/repositories/memory_store';

export class ImageCache {
  constructor(private readonly store: IMemoryStore) { }

  /**
   * Initialize cache from extracted ArticleItems.
   */
  setFromItems(tabId: number, items: ArticleItem[]): ImageAsset[] {
    const images = items.filter((i): i is Extract<ArticleItem, { kind: 'image' }> => i.kind === 'image');
    // Filter out WebP images - WeChat API doesn't support WebP format (error 40005)
    const supportedImages = images.filter((img) => !isWebpUrl(img.url));
    const normalized = this.normalize(supportedImages.map((img) => ({ ...img })));
    this.store.updateContext(tabId, { cachedImages: normalized });
    return normalized;
  }

  /**
   * Merge uploaded info (remoteUrl/mediaId/localSrc) back to cache.
   */
  mergeUploads(tabId: number, uploads: ImageAsset[]): ImageAsset[] {
    const existing = this.get(tabId);
    const byUrl = new Map(existing.map((img) => [normalizeUrl(img.url), img]));
    const bySeq = new Map(existing.map((img) => [img.sequence, img]));

    uploads.forEach((u) => {
      const target = byUrl.get(normalizeUrl(u.url)) ?? bySeq.get(u.sequence);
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
      const normalized = normalizeUrl(img.url);
      if (normalized && seenUrl.has(normalized)) return;
      if (seenSeq.has(img.sequence)) return;
      out.push({ ...img, url: normalized || img.url });
      if (normalized) seenUrl.add(normalized);
      seenSeq.add(img.sequence);
    });
    return out.map((img, idx) => ({ ...img, sequence: idx + 1 }));
  }
}

function normalizeUrl(src: string): string {
  if (!src) return src;
  try {
    const u = new URL(src);
    u.hash = '';
    return u.toString();
  } catch (_err) {
    return src;
  }
}

/**
 * Check if URL points to a WebP image (not supported by WeChat API).
 */
function isWebpUrl(url: string): boolean {
  if (!url) return false;
  return /\.webp(\?|#|$)/i.test(url);
}
