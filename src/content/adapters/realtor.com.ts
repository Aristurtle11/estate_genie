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

export function extract(document: Document, url: string): ArticleItem[] {
  void url; // currently unused
  const items: ArticleItem[] = [];
  let imageSeq = 1;
  const seenSrc = new Set<string>();

  // Hero image
  const heroImg = document.querySelector('[data-testid="article-hero-featured-image"] img');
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
  const h1 = document.querySelector('h1');
  if (h1 && h1.textContent?.trim()) {
    items.push({
      kind: 'heading',
      level: 2,
      text: h1.textContent.trim(),
    });
  }

  // Subheadings within article
  const subHeadings = Array.from(document.querySelectorAll('h2, h3'));
  subHeadings.forEach((h) => {
    const text = h.textContent?.trim();
    if (!text) return;
    const level: HeadingItem['level'] = h.tagName.toLowerCase() === 'h2' ? 3 : 4;
    items.push({ kind: 'heading', level, text });
  });

  // Paragraphs
  const paragraphs = Array.from(document.querySelectorAll('.core-paragraph'));
  paragraphs.forEach((p, idx) => {
    const text = p.textContent?.trim();
    if (!text) return;
    items.push({ kind: 'paragraph', text, index: idx });
  });

  // Inline images
  const inlineImgs = Array.from(document.querySelectorAll('img[data-testid="picture-img"]'));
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
