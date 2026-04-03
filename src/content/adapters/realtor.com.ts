/* eslint-env browser */
/* eslint-env browser */
/* eslint-disable no-undef */
/* eslint-env browser */
import { ArticleItem, HeadingItem, ImageItem } from '@/types/models';
import { injectSponsorAndCard } from '@/content/injectors/sponsor';

const getAttr = (el: Element, names: string[]) => {
  for (const name of names) {
    const val = el.getAttribute(name);
    if (val) return val;
  }
  return null;
};

type HeroCandidate = {
  src: string;
  alt?: string;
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

function stripHtml(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return doc.body.textContent?.trim() ?? '';
  }
  // Fallback for non-browser (tests)
  return html.replace(/<[^>]+>/g, '').trim();
}

function extractFromNextData(document: Document, pageUrl: string): ArticleItem[] | null {
  const scripts = Array.from(document.querySelectorAll('script')).map((s) => s.textContent || '');
  const findBlocks = (o: any): any[] | null => {
    if (!o || typeof o !== 'object') return null;
    if (Array.isArray(o)) {
      for (const v of o) {
        const r = findBlocks(v);
        if (r) return r;
      }
      return null;
    }
    if (o.editorBlocks) return o.editorBlocks as any[];
    for (const k of Object.keys(o)) {
      const r = findBlocks(o[k]);
      if (r) return r;
    }
    return null;
  };

  let bestBlocks: any[] | null = null;

  scripts
    .filter((t) => t.includes('editorBlocks'))
    .forEach((target) => {
      const idx = target.indexOf('{"props"');
      if (idx < 0) return;
      const jsonStr = target.slice(idx);
      let parsed: any;
      for (let i = jsonStr.length; i > 0; i -= 1) {
        try {
          parsed = JSON.parse(jsonStr.slice(0, i));
          break;
        } catch (e) {
          /* continue */
        }
      }
      if (!parsed) return;
      const blocks = findBlocks(parsed);
      if (Array.isArray(blocks) && blocks.length) {
        if (!bestBlocks || blocks.length > bestBlocks.length) {
          bestBlocks = blocks;
        }
      }
    });

  if (!bestBlocks) return null;

  const items: ArticleItem[] = [];
  let imgSeq = 1;
  let paraIdx = 0;

  const blocks: any[] = bestBlocks;
  blocks.forEach((b: any) => {
    switch (b.__typename) {
      case 'CoreHeading': {
        const text = stripHtml(b.renderedHtml || b.attributes?.content || '');
        if (!text) break;
        const level: HeadingItem['level'] = (Number(b.attributes?.level) as any) || 2;
        items.push({ kind: 'heading', level: (level < 2 || level > 4 ? 2 : level) as any, text });
        break;
      }
      case 'CoreParagraph': {
        const text = stripHtml(b.renderedHtml || b.attributes?.content || '');
        if (!text) break;
        paraIdx += 1;
        items.push({ kind: 'paragraph', index: paraIdx, text });
        break;
      }
      case 'CoreImage': {
        const rawSrc = b.attributes?.src || '';
        const src = normalizeUrl(toAbsoluteUrl(rawSrc, pageUrl));
        if (!src) break;
        const alt = b.attributes?.alt || undefined;
        const caption = stripHtml(b.attributes?.caption || b.renderedHtml || '') || undefined;
        const credit = typeof b.imageCredit === 'string' ? b.imageCredit.trim() : undefined;
        items.push({
          kind: 'image',
          sequence: imgSeq++,
          url: src,
          alt,
          caption,
          credit,
          uploadStrategy: 'buffer',
        });
        break;
      }
      default:
        break;
    }
  });

  return items.length ? items : null;
}

function extractHeroFromMetadata(document: Document, pageUrl: string): HeroCandidate | null {
  const rawSrc =
    document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
    document.querySelector('meta[name="twitter:image"]')?.getAttribute('content');
  if (!rawSrc) return null;

  const src = normalizeUrl(toAbsoluteUrl(rawSrc, pageUrl));
  if (!src) return null;

  const alt =
    findMatchingImageAlt(document, src, pageUrl) ||
    document.querySelector('meta[property="og:image:alt"]')?.getAttribute('content')?.trim() ||
    undefined;

  return { src, alt };
}

function findMatchingImageAlt(document: Document, targetUrl: string, pageUrl: string): string | undefined {
  const images = Array.from(document.querySelectorAll('img'));
  for (const img of images) {
    const rawSrc = getAttr(img, ['data-src', 'src']);
    if (!rawSrc) continue;
    const normalized = normalizeUrl(toAbsoluteUrl(rawSrc, pageUrl));
    if (normalized !== targetUrl) continue;
    const alt = img.getAttribute('alt')?.trim();
    if (alt) return alt;
  }
  return undefined;
}

function isSponsorLikeImage(img: Element, main: Element): boolean {
  const alt = img.getAttribute('alt')?.trim().toLowerCase() || '';
  if (alt.includes('logo')) return true;

  const keywords = ['powered by', 'sponsor', 'sponsored', 'attribution', 'partner'];
  const docBody = img.ownerDocument?.body;
  let node: Element | null = img;
  while (node && node !== main && node !== docBody) {
    const text = node.textContent?.trim().toLowerCase() || '';
    if (keywords.some((keyword) => text.includes(keyword))) return true;
    const cls = Array.from(node.classList).join(' ').toLowerCase();
    if (
      keywords.some(
        (keyword) =>
          cls.includes(keyword) ||
          cls.includes(keyword.replace(/\s+/g, '-')) ||
          cls.includes(keyword.replace(/\s+/g, ''))
      )
    ) {
      return true;
    }
    node = node.parentElement;
  }

  return false;
}

function assignCoverUploadStrategy(items: ArticleItem[], preferredCoverUrl?: string | null) {
  const images = items.filter((item): item is ImageItem => item.kind === 'image');
  if (!images.length) return;

  images.forEach((img) => {
    img.uploadStrategy = 'buffer';
  });

  const preferredBase = preferredCoverUrl ? basename(preferredCoverUrl) : '';
  const cover =
    (preferredBase ? images.find((img) => basename(img.url) === preferredBase) : undefined) ||
    images[0];

  if (cover) {
    cover.uploadStrategy = 'permanent';
  }
}

export function extract(document: Document, url: string): ArticleItem[] {
  // 1) 优先使用 NEXT 数据；如果已拿到正文块，就只补缺图片和必要标题
  const nextItems = extractFromNextData(document, url) ?? [];
  const hasNextContent = nextItems.length > 0;
  const items: ArticleItem[] = [...nextItems];
  let imageSeq = items.filter((i) => i.kind === 'image').length + 1;
  const seenBasename = new Set(
    items
      .filter((i): i is ImageItem => i.kind === 'image')
      .map((i) => basename(i.url))
  );
  const seenParagraph = new Set(
    items.filter((i) => i.kind === 'paragraph').map((i) => i.text.trim())
  );
  const seenHeading = new Set(
    items.filter((i) => i.kind === 'heading').map((i) => `${i.level}:${i.text.trim()}`)
  );
  const hasHeading = items.some((i) => i.kind === 'heading');

  const root =
    document.querySelector('#main-content') ||
    document.querySelector('[data-testid="article-body"]') ||
    document.querySelector('[data-testid="article-container"]') ||
    document.querySelector('main') ||
    document.querySelector('article') ||
    document.body;
  const main = pickMainColumn(root);

  // Hero image
  const metadataHero = extractHeroFromMetadata(document, url);
  const heroImg =
    main.querySelector('[data-testid="article-hero-featured-image"] img') ||
    root.querySelector('[data-testid="article-hero-featured-image"] img') ||
    root.querySelector('img[data-testid="picture-img"]');
  const heroSrcRaw = heroImg ? getAttr(heroImg, ['data-src', 'src']) : null;
  const heroSrc = metadataHero?.src || (heroSrcRaw ? normalizeUrl(toAbsoluteUrl(heroSrcRaw, url)) : null);
  const heroBase = heroSrc ? basename(heroSrc) : null;
  if (heroSrc && heroBase && !seenBasename.has(heroBase)) {
    items.unshift({
      kind: 'image',
      sequence: 1,
      url: heroSrc,
      alt: metadataHero?.alt || heroImg?.getAttribute('alt') || undefined,
      uploadStrategy: 'permanent',
    });
    seenBasename.add(heroBase);
  }

  // 如果 NEXT 数据已提供正文，则不重复补充段落/标题；只补 h1 作为标题缺失兜底
  if (!hasNextContent) {
    // Main title 不再插入正文，避免被当作正文翻译；仅保留 NEXT 提供的正文标题
    const h1 = main.querySelector('h1') || document.querySelector('h1');
    if (h1 && h1.textContent?.trim()) {
      const text = h1.textContent.trim();
      const key = `2:${text}`;
      if (!seenHeading.has(key)) {
        // 可选：如需在 UI 展示原文标题，可存为备用，但不入正文 items
        seenHeading.add(key);
      }
    }

    let fallbackParagraphIdx = 0;
    const contentNodes = Array.from(main.querySelectorAll('h2, h3, .core-paragraph'));
    contentNodes.forEach((node) => {
      if (node.matches('h2, h3')) {
        const text = node.textContent?.trim();
        if (!text) return;
        const level: HeadingItem['level'] = node.tagName.toLowerCase() === 'h2' ? 3 : 4;
        const key = `${level}:${text}`;
        if (seenHeading.has(key)) return;
        seenHeading.add(key);
        items.push({ kind: 'heading', level, text });
        return;
      }

      const text = node.textContent?.trim();
      if (!text) return;
      if (seenParagraph.has(text)) return;
      seenParagraph.add(text);
      fallbackParagraphIdx += 1;
      items.push({ kind: 'paragraph', text, index: fallbackParagraphIdx });
    });
  } else {
    // NEXT 已有正文，标题已在 editorBlocks，DOM h1 不再额外插入
  }

  // 如果完全没有标题，兜底用 h1 添加一个 heading（用于 UI/测试），但翻译时会被过滤
  if (!hasHeading) {
    const h1 = main.querySelector('h1') || document.querySelector('h1');
    let text = h1?.textContent?.trim();
    if (!text) {
      const docTitle = document.title?.trim();
      text = docTitle || '';
    }
    if (text) {
      const key = `2:${text}`;
      if (!seenHeading.has(key)) {
        items.unshift({ kind: 'heading', level: 2, text });
        seenHeading.add(key);
      }
    }
    // 兜底仍无标题时，填入占位标题，保证至少有一个 heading（供测试/UI），翻译阶段会过滤掉与 ctx.title 相同的标题
    if (!items.some((i) => i.kind === 'heading')) {
      items.unshift({ kind: 'heading', level: 2, text: 'Untitled' });
    }
  }

  // Inline images：在正文区域内全局抓取，同时排除明显的侧栏/广告容器
  const isInSidebar = (el: Element) => {
    const sideKeywords = ['sidebar', 'related', 'editor', 'rail', 'ads', 'newsletter'];
    let node: Element | null = el;
    while (node && node !== main && node !== document.body) {
      const cls = Array.from(node.classList).join(' ').toLowerCase();
      if (sideKeywords.some((k) => cls.includes(k))) return true;
      node = node.parentElement;
    }
    return false;
  };

  const inlineImgs = Array.from(
    main.querySelectorAll('figure img, img[data-testid="picture-img"], img[src*="rdcpix.com"]')
  ).filter((img) => {
    if (isInSidebar(img)) return false;
    if (isSponsorLikeImage(img, main)) return false;
    return main.contains(img) || !!img.closest('[data-testid="article-body"]') || !!img.closest('article');
  });
  inlineImgs.forEach((img) => {
    const rawSrc = getAttr(img, ['data-src', 'src']);
    if (!rawSrc) return;
    const src = normalizeUrl(toAbsoluteUrl(rawSrc, url));
    if (!src) return;
    const base = basename(src);
    if (!base || seenBasename.has(base)) return;
    seenBasename.add(base);
    const alt = img.getAttribute('alt') || undefined;
    items.push({
      kind: 'image',
      sequence: imageSeq++,
      url: src,
      alt,
      uploadStrategy: 'buffer',
    } as ImageItem);
  });

  assignCoverUploadStrategy(items, heroSrc);

  return injectSponsorAndCard(items);
}

function toAbsoluteUrl(src: string, baseUrl: string): string {
  try {
    return new URL(src, baseUrl).toString();
  } catch (_err) {
    return src;
  }
}

/**
 * 将 rdcpix.com 图片 URL 转换为高分辨率 JPG 格式
 * -w343_q80.webp → -w925_q80.jpg
 * srd_q80.webp → srd_q80.jpg
 * srd_q80.jpg → srd-w925_q80.jpg
 */
function toHighResJpg(src: string): string {
  if (!src.includes('rdcpix.com')) return src;
  let result = src;
  // Convert webp to high-res jpg: -w343_q80.webp → -w925_q80.jpg
  result = result.replace(/-w\d+_q\d+\.webp$/i, '-w925_q80.jpg');
  // Convert srd webp variants to jpg: srd_q80.webp → srd_q80.jpg
  result = result.replace(/srd_q80\.webp$/i, 'srd_q80.jpg');
  // If already jpg but low res, upgrade: -w343_q80.jpg → -w925_q80.jpg
  result = result.replace(/-w\d+_q80\.jpg$/i, '-w925_q80.jpg');
  // Handle URLs without width spec but with _q80: srd_q80.jpg → srd-w925_q80.jpg
  if (result.includes('srd_q80') && !result.includes('-w')) {
    result = result.replace('srd_q80', 'srd-w925_q80');
  }
  return result;
}

function normalizeUrl(src: string): string {
  try {
    const u = new URL(src);
    u.hash = '';
    u.search = ''; // 去除尺寸/裁剪等 query，避免同图多 URL
    // 转换为高分辨率 JPG
    return toHighResJpg(u.toString());
  } catch (_err) {
    return toHighResJpg(src);
  }
}

function basename(src: string): string {
  try {
    const u = new URL(src);
    const name = u.pathname.split('/').filter(Boolean).pop() ?? '';
    return name.toLowerCase();
  } catch (_err) {
    const parts = src.split('/').filter(Boolean);
    return (parts.pop() ?? '').toLowerCase();
  }
}
