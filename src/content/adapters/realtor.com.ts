/* eslint-env browser */
/* eslint-env browser */
/* eslint-disable no-undef */
/* eslint-env browser */
import { ArticleItem, HeadingItem, ImageItem } from '@/types/models';

const getAttr = (el: Element, names: string[]) => {
  for (const name of names) {
    const val = el.getAttribute(name);
    if (val) return val;
  }
  return null;
};

function pickMainColumn(root: Element): Element {
  const cols = Array.from(root.querySelectorAll('[class*="Col__StyledCol"], [data-testid="article-body"]'));
  if (!cols.length) return root;
  let best = cols[0];
  let bestScore = 0;
  cols.forEach((col) => {
    const paragraphs = Array.from(col.querySelectorAll('.core-paragraph'));
    const score = paragraphs.reduce((acc, p) => acc + (p.textContent?.length ?? 0), 0);
    if (score > bestScore) {
      bestScore = score;
      best = col;
    }
  });
  return best;
}

export function extract(document: Document, url: string): ArticleItem[] {
  void url; // currently unused
  const items: ArticleItem[] = [];
  let imageSeq = 1;
  const seenSrc = new Set<string>();

  const root =
    document.querySelector('#main-content') ||
    document.querySelector('[data-testid="article-body"]') ||
    document.querySelector('[data-testid="article-container"]') ||
    document.querySelector('main') ||
    document.querySelector('article') ||
    document.body;
  const main = pickMainColumn(root);

  // Hero image
  const heroImg = main.querySelector('[data-testid="article-hero-featured-image"] img') ||
    document.querySelector('[data-testid="article-hero-featured-image"] img');
  const heroSrc = heroImg ? getAttr(heroImg, ['data-src', 'src']) : null;
  if (heroImg && heroSrc) {
    items.push({
      kind: 'image',
      sequence: imageSeq++,
      url: heroSrc,
      alt: heroImg.getAttribute('alt') || undefined,
      uploadStrategy: 'permanent',
    });
    seenSrc.add(heroSrc);
  }

  // Main title
  const h1 = main.querySelector('h1') || document.querySelector('h1');
  if (h1 && h1.textContent?.trim()) {
    items.push({
      kind: 'heading',
      level: 2,
      text: h1.textContent.trim(),
    });
  }

  // Subheadings within article
  const subHeadings = Array.from(main.querySelectorAll('h2, h3'));
  subHeadings.forEach((h) => {
    const text = h.textContent?.trim();
    if (!text) return;
    const level: HeadingItem['level'] = h.tagName.toLowerCase() === 'h2' ? 3 : 4;
    items.push({ kind: 'heading', level, text });
  });

  // Paragraphs
  const paragraphs = Array.from(main.querySelectorAll('.core-paragraph'));
  paragraphs.forEach((p, idx) => {
    const text = p.textContent?.trim();
    if (!text) return;
    items.push({ kind: 'paragraph', text, index: idx });
  });

  // Inline images
  const inlineImgs = Array.from(main.querySelectorAll('figure img, img[data-testid="picture-img"]'));
  inlineImgs.forEach((img) => {
    const src = getAttr(img, ['data-src', 'src']);
    if (!src || seenSrc.has(src)) return;
    seenSrc.add(src);
    const alt = img.getAttribute('alt') || undefined;
    items.push({
      kind: 'image',
      sequence: imageSeq++,
      url: src,
      alt,
      uploadStrategy: 'buffer',
    } as ImageItem);
  });

  return items;
}
