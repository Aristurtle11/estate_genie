import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FetchFn } from '../wechat_service';
import { WeChatService } from '../wechat_service';

const ok = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  );

describe('WeChatService', () => {
  let token = 'TOKEN';
  const getToken = vi.fn(async () => token);
  const refreshToken = vi.fn(async () => {
    token = 'TOKEN_NEW';
    return token;
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fetchSpy: any;

  beforeEach(() => {
    token = 'TOKEN';
    getToken.mockClear();
    refreshToken.mockClear();
    fetchSpy = vi.fn();
  });

  it('upload cover image success', async () => {
    fetchSpy.mockImplementation(() => ok({ media_id: 'MID', url: 'U' }));
    const svc = new WeChatService(getToken, refreshToken, fetchSpy as unknown as FetchFn);
    const res = await svc.uploadCoverImage(new Blob(['a']), 'a.jpg');
    expect(res.mediaId).toBe('MID');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('add_material?access_token=TOKEN&type=image'),
      expect.any(Object)
    );
  });

  it('token invalid then refresh and retry', async () => {
    fetchSpy
      .mockImplementationOnce(() => ok({ errcode: 40014, errmsg: 'expired' }))
      .mockImplementationOnce(() => ok({ media_id: 'NEW', url: 'U' }));
    const svc = new WeChatService(getToken, refreshToken, fetchSpy as unknown as FetchFn);
    const res = await svc.uploadCoverImage(new Blob(['a']), 'a.jpg');
    expect(res.mediaId).toBe('NEW');
    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('propagates non-token errors', async () => {
    fetchSpy.mockImplementation(() => ok({ errcode: 50001, errmsg: 'forbidden' }));
    const svc = new WeChatService(getToken, refreshToken, fetchSpy as unknown as FetchFn);
    await expect(svc.uploadArticleImage(new Blob(['a']), 'a.jpg')).rejects.toThrow('forbidden');
  });

  it('create draft returns media id', async () => {
    fetchSpy.mockImplementation(() => ok({ media_id: 'DRAFT' }));
    const svc = new WeChatService(getToken, refreshToken, fetchSpy as unknown as FetchFn);
    const res = await svc.createDraft({ articles: [] });
    expect(res.mediaId).toBe('DRAFT');
  });

  it('update draft succeeds', async () => {
    fetchSpy.mockImplementation(() => ok({ errcode: 0 }));
    const svc = new WeChatService(getToken, refreshToken, fetchSpy as unknown as FetchFn);
    await expect(
      svc.updateDraftTitle('MID', 0, {
        title: 't',
        content: '<p></p>',
        thumb_media_id: 'COVER',
      })
    ).resolves.toBeUndefined();
  });
});
