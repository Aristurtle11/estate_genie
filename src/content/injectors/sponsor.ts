import type { ArticleItem, ImageItem } from '@/types/models';

const SPONSOR_ID = '__wash_articles_sponsor__';

const getUrl = (path: string) => {
  try {
    // @ts-ignore
    if (typeof chrome !== 'undefined' && chrome?.runtime?.getURL) return chrome.runtime.getURL(path);
  } catch (e) {
    /* ignore */
  }
  return path;
};

const SPONSOR_URL = getUrl('asset/long.png');
const CARD_URL = getUrl('asset/squre.png');

export function injectSponsorAndCard(items: ArticleItem[]): ArticleItem[] {
  const list = [...items];
  const hasSponsor = list.some((i) => i.kind === 'image' && (i as ImageItem).isSponsor);
  const hasCard = list.some((i) => i.kind === 'image' && (i as ImageItem).isBusinessCard);

  if (!hasSponsor) {
    const paraIdx = list
      .map((i, idx) => ({ i, idx }))
      .filter((x) => x.i.kind === 'paragraph')
      .map((x) => x.idx);
    let insertAt = list.length;
    if (paraIdx.length) {
      insertAt = paraIdx[Math.floor(paraIdx.length / 2)] + 1;
    }
    const sponsor: ImageItem = {
      kind: 'image',
      url: SPONSOR_URL,
      alt: '',
      caption: '',
      credit: '',
      isSponsor: true,
      sponsorId: SPONSOR_ID,
      uploadStrategy: 'buffer',
      sequence: Number.MAX_SAFE_INTEGER,
    };
    list.splice(insertAt, 0, sponsor);
  }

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

