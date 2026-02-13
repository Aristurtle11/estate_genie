/* eslint-env node */
import { describe, expect, it } from 'vitest';

import type { ArticleItem, ImageItem } from '@/types/models';

import { injectSponsorAndCard } from '../sponsor';

describe('injectSponsorAndCard', () => {
  it('injects business card only and never injects sponsor image', () => {
    const items: ArticleItem[] = [{ kind: 'paragraph', text: 'body' }];
    const result = injectSponsorAndCard(items);
    const images = result.filter((i): i is ImageItem => i.kind === 'image');

    expect(images.some((i) => i.isSponsor)).toBe(false);
    expect(images.some((i) => i.isBusinessCard)).toBe(true);
  });

  it('does not duplicate business card when already present', () => {
    const items: ArticleItem[] = [
      { kind: 'paragraph', text: 'body' },
      { kind: 'image', sequence: 99, url: 'card.jpg', isBusinessCard: true },
    ];
    const result = injectSponsorAndCard(items);
    const cards = result.filter((i) => i.kind === 'image' && i.isBusinessCard);

    expect(cards).toHaveLength(1);
  });
});
