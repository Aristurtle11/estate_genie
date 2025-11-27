/* eslint-disable no-undef */
/* eslint-env browser */
import { extract as extractRealtor } from './realtor.com';

import type { ArticleItem } from '@/types/models';

type AdapterFn = (document: Document, url: string) => ArticleItem[];

const adapterMap: Record<string, AdapterFn> = {
  'realtor.com': extractRealtor,
};

export function resolveAdapter(url: string): AdapterFn {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    const entry = Object.entries(adapterMap).find(([domain]) => hostname.endsWith(domain));
    return entry ? entry[1] : fallback;
  } catch {
    return fallback;
  }
}

const fallback: AdapterFn = () => [];
