import { describe, expect, it } from 'vitest';

import { MemoryStore } from '../memory_store';

import type { WorkflowContext } from '@/types/models';

const baseContext: WorkflowContext = {
  sourceUrl: 'https://example.com',
  items: [],
  cachedImages: [],
  counts: { paragraphs: 0, images: 0, headings: 0 },
};

describe('MemoryStore', () => {
  it('creates new context when absent', () => {
    const store = new MemoryStore();
    store.updateContext(1, baseContext);
    const ctx = store.getContext(1);
    expect(ctx?.sourceUrl).toBe('https://example.com');
    expect(ctx?.counts.images).toBe(0);
  });

  it('merges partial updates without dropping existing fields', () => {
    const store = new MemoryStore();
    store.updateContext(1, baseContext);
    store.updateContext(1, { title: 'New Title', counts: { paragraphs: 3, images: 1, headings: 1 } });
    const ctx = store.getContext(1);
    expect(ctx?.title).toBe('New Title');
    // items should still exist
    expect(ctx?.items).toEqual([]);
    // counts replaced by partial (shallow merge), expected new values
    expect(ctx?.counts.paragraphs).toBe(3);
  });

  it('clears context for tab', () => {
    const store = new MemoryStore();
    store.updateContext(2, baseContext);
    store.clearContext(2);
    expect(store.getContext(2)).toBeUndefined();
  });
});
