import { WeChatDraftPayload, WeChatArticlePayload } from '@/types/models';

const TOKEN_INVALID_CODES = new Set([40001, 40014, 42001, 42002, 42003]);

export interface IWeChatService {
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

export class WeChatService implements IWeChatService {
  private readonly fetchImpl: FetchFn;

  constructor(
    private readonly getToken: () => Promise<string | null>,
    private readonly refreshToken: () => Promise<string | null>,
    fetchImpl: FetchFn = fetch
  ) {
    // bind to globalThis to avoid "Illegal invocation" when stored and called later
    this.fetchImpl = (input: RequestInfo | URL, init?: RequestInit) =>
      fetchImpl.call(globalThis, input as any, init);
  }

  private async callWechat<T>(
    buildUrl: (token: string) => string,
    buildInit: (token: string) => RequestInit,
    retry = true
  ): Promise<T> {
    const token = await this.getToken();
    if (!token) throw new Error('wechat_token_missing');

    const resp = await this.fetchImpl(buildUrl(token), buildInit(token));
    const json = (await resp.json()) as { errcode?: number; errmsg?: string } & Record<string, unknown>;

    if (json.errcode && json.errcode !== 0) {
      if (retry && TOKEN_INVALID_CODES.has(json.errcode)) {
        const newToken = await this.refreshToken();
        if (!newToken) throw new Error(json.errmsg || 'token_refresh_failed');
        return this.callWechat(buildUrl, buildInit, false);
      }
      throw new Error(json.errmsg || `wechat_error_${json.errcode}`);
    }
    return json as T;
  }

  async uploadCoverImage(blob: Blob, filename: string): Promise<{ mediaId: string; url: string }> {
    const result = await this.callWechat<{ media_id: string; url: string }>(
      (token) =>
        `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`,
      (_token) => {
        const form = new FormData();
        form.append('media', blob, filename);
        return { method: 'POST', body: form };
      }
    );
    return { mediaId: result.media_id, url: result.url };
  }

  async uploadArticleImage(blob: Blob, filename: string): Promise<string> {
    const result = await this.callWechat<{ url: string }>(
      (token) => `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${token}`,
      (_token) => {
        const form = new FormData();
        form.append('media', blob, filename);
        return { method: 'POST', body: form };
      }
    );
    return result.url;
  }

  async createDraft(payload: WeChatDraftPayload): Promise<{ mediaId: string }> {
    const result = await this.callWechat<{ media_id: string }>(
      (token) => `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
      (_token) => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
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
    await this.callWechat(
      (token) => `https://api.weixin.qq.com/cgi-bin/draft/update?access_token=${token}`,
      (_token) => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ media_id: mediaId, index, articles: article }),
      })
    );
  }
}
