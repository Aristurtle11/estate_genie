import { TokenFetcher } from '@/background/repositories/settings_repository';

const STABLE_TOKEN_URL = 'https://api.weixin.qq.com/cgi-bin/stable_token';

export const stableTokenFetcher: TokenFetcher = async ({ appid, secret, force_refresh }) => {
  const body = {
    grant_type: 'client_credential',
    appid,
    secret,
    force_refresh: !!force_refresh,
  };

  const resp = await fetch(STABLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await resp.json()) as {
    access_token?: string;
    expires_in?: number;
    errcode?: number;
    errmsg?: string;
  };
  return {
    access_token: json.access_token ?? '',
    expires_in: json.expires_in ?? 0,
    errcode: json.errcode,
    errmsg: json.errmsg,
  };
};
