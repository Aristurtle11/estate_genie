import type { ArticleItem, ImageItem } from '@/types/models';

const getUrl = (path: string) => {
  try {
    // @ts-ignore
    if (typeof chrome !== 'undefined' && chrome?.runtime?.getURL) return chrome.runtime.getURL(path);
  } catch (e) {
    /* ignore */
  }
  return path;
};

const CARD_URL = getUrl('asset/squre.png');

export function injectSponsorAndCard(items: ArticleItem[]): ArticleItem[] {
  const list = [...items];
  const hasCard = list.some((i) => i.kind === 'image' && (i as ImageItem).isBusinessCard);

  if (!hasCard) {
    const card: ImageItem = {
      kind: 'image',
      url: CARD_URL,
      alt: '',
      caption: '',
      credit: '',
      isBusinessCard: true,
      uploadStrategy: 'buffer',
      sequence: Number.MAX_SAFE_INTEGER,
    };
    list.push(card);
  }

  // re-sequence images
  let seq = 1;
  list.forEach((item) => {
    if (item.kind === 'image') {
      (item as ImageItem).sequence = seq++;
    }
  });

  return list;
}
