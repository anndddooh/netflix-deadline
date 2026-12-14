import type {
  GetWatchlistResponse,
  SyncWatchlistRequest,
  SyncWatchlistResponse,
} from '@netflix-deadline/shared';

export interface ApiSettings {
  apiUrl: string;
  token: string;
}

/** 保存済みの接続設定。未設定なら null */
export async function loadSettings(): Promise<ApiSettings | null> {
  const v = await chrome.storage.local.get(['apiUrl', 'token']);
  const apiUrl = ((v.apiUrl as string | undefined) ?? '').replace(/\/$/, '');
  const token = (v.token as string | undefined) ?? '';
  return apiUrl && token ? { apiUrl, token } : null;
}

async function request<T>(
  { apiUrl, token }: ApiSettings,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

export const getWatchlist = (s: ApiSettings) =>
  request<GetWatchlistResponse>(s, '/api/watchlist');

export const postSync = (s: ApiSettings, payload: SyncWatchlistRequest) =>
  request<SyncWatchlistResponse>(s, '/api/watchlist/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
