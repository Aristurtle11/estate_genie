/**
 * WeChat Proxy Service
 * Calls the cloud-hosted proxy instead of direct WeChat API.
 * No token management needed - the proxy handles authentication.
 */

import { WeChatDraftPayload, WeChatArticlePayload } from '@/types/models';

export interface IWeChatProxyService {
    uploadCoverImage(blob: Blob, filename: string): Promise<{ mediaId: string; url: string }>;
    uploadArticleImage(blob: Blob, filename: string): Promise<string>;
    createDraft(payload: WeChatDraftPayload): Promise<{ mediaId: string }>;
    updateDraftTitle(
        mediaId: string,
        index: number,
        article: Pick<
            WeChatArticlePayload,
            | 'title'
            | 'digest'
            | 'content'
            | 'thumb_media_id'
            | 'content_source_url'
            | 'need_open_comment'
            | 'only_fans_can_comment'
        >
    ): Promise<void>;
}

export type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Convert a Blob to base64 string
 */
async function blobToBase64(blob: Blob): Promise<string> {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

export class WeChatProxyService implements IWeChatProxyService {
    private readonly fetchImpl: FetchFn;

    constructor(
        private readonly proxyBaseUrl: string,
        fetchImpl: FetchFn = fetch
    ) {
        // Ensure no trailing slash
        this.proxyBaseUrl = proxyBaseUrl.replace(/\/$/, '');
        // Bind to globalThis to avoid "Illegal invocation" when stored and called later
        this.fetchImpl = (input: RequestInfo | URL, init?: RequestInit) =>
            fetchImpl.call(globalThis, input as any, init);
    }

    private async callProxy<T>(endpoint: string, body: unknown): Promise<T> {
        const url = `${this.proxyBaseUrl}${endpoint}`;
        const maxRetries = 3;
        const retryDelayMs = 2000;

        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const resp = await this.fetchImpl(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                });

                const json = (await resp.json()) as { errcode?: number; errmsg?: string } & Record<string, unknown>;

                if (json.errcode && json.errcode !== 0) {
                    throw new Error(json.errmsg || `wechat_error_${json.errcode}`);
                }
                return json as T;
            } catch (err) {
                lastError = err instanceof Error ? err : new Error(String(err));
                const isNetworkError = lastError.message.includes('Failed to fetch') ||
                    lastError.message.includes('CORS') ||
                    lastError.message.includes('NetworkError') ||
                    lastError.message.includes('network');

                // Only retry on network errors (cold start), not on WeChat API errors
                if (isNetworkError && attempt < maxRetries) {
                    console.log(`[WeChatProxy] Retry ${attempt}/${maxRetries} after cold start error, waiting ${retryDelayMs}ms...`);
                    await this.delay(retryDelayMs);
                    continue;
                }
                throw lastError;
            }
        }

        throw lastError || new Error('Unknown error');
    }

    private delay(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async uploadCoverImage(blob: Blob, filename: string): Promise<{ mediaId: string; url: string }> {
        const data = await blobToBase64(blob);
        const result = await this.callProxy<{ media_id: string; url: string }>(
            '/api/wechat/material/add',
            {
                filename,
                data,
                mimeType: blob.type || 'image/jpeg',
            }
        );
        return { mediaId: result.media_id, url: result.url };
    }

    async uploadArticleImage(blob: Blob, filename: string): Promise<string> {
        const data = await blobToBase64(blob);
        const result = await this.callProxy<{ url: string }>(
            '/api/wechat/media/uploadimg',
            {
                filename,
                data,
                mimeType: blob.type || 'image/jpeg',
            }
        );
        return result.url;
    }

    async createDraft(payload: WeChatDraftPayload): Promise<{ mediaId: string }> {
        const result = await this.callProxy<{ media_id: string }>(
            '/api/wechat/draft/add',
            payload
        );
        return { mediaId: result.media_id };
    }

    async updateDraftTitle(
        mediaId: string,
        index: number,
        article: Pick<
            WeChatArticlePayload,
            | 'title'
            | 'digest'
            | 'content'
            | 'thumb_media_id'
            | 'content_source_url'
            | 'need_open_comment'
            | 'only_fans_can_comment'
        >
    ): Promise<void> {
        await this.callProxy(
            '/api/wechat/draft/update',
            { media_id: mediaId, index, articles: article }
        );
    }
}
