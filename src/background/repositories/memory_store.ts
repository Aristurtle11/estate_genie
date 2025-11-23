import { WorkflowContext } from '@/types/models';

export interface IMemoryStore {
  getContext(tabId: number): WorkflowContext | undefined;
  updateContext(tabId: number, partial: Partial<WorkflowContext>): void;
  clearContext(tabId: number): void;
}

export class MemoryStore implements IMemoryStore {
  private readonly store = new Map<number, WorkflowContext>();

  getContext(tabId: number): WorkflowContext | undefined {
    return this.store.get(tabId);
  }

  updateContext(tabId: number, partial: Partial<WorkflowContext>): void {
    const existing = this.store.get(tabId);
    if (existing) {
      this.store.set(tabId, { ...existing, ...partial });
    } else {
      // When creating new, require at least sourceUrl & items to reduce invalid state.
      const defaults = {
        items: [],
        cachedImages: [],
        counts: { paragraphs: 0, images: 0, headings: 0 },
        sourceUrl: '',
      } as WorkflowContext;
      this.store.set(tabId, { ...defaults, ...partial });
    }
  }

  clearContext(tabId: number): void {
    this.store.delete(tabId);
  }
}
