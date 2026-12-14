import type { StreamingService } from '@netflix-deadline/shared';

// 一覧「全体」を表示する URL だけを対象にする。
// Prime の /watchlist/movie・/watchlist/tv のような絞り込み表示を同期すると、
// 表示されていない作品がマイリストから外されたとみなされて削除されてしまう。
const NETFLIX_PATH = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/browse\/my-list\/?$/i;
const PRIME_TAIL = '(?:\\/mystuff)?\\/watchlist(?:\\/all)?(?:\\/ref=[^/]*)?\\/?$';
const AMAZON_PATH = new RegExp(`^(?:\\/-\\/[a-z_]+)?\\/gp\\/video${PRIME_TAIL}`, 'i');
const PRIMEVIDEO_PATH = new RegExp(
  `^(?:\\/-\\/[a-z_]+)?(?:\\/region\\/[a-z]+)?${PRIME_TAIL}`,
  'i'
);

/** マイリスト画面の URL ならサービス名を、それ以外なら null を返す */
export function myListService(rawUrl: string | undefined): StreamingService | null {
  if (!rawUrl || !URL.canParse(rawUrl)) return null;
  const { hostname, pathname, searchParams } = new URL(rawUrl);
  if (hostname === 'www.netflix.com') {
    // ?jbv= は作品詳細モーダル表示中。「関連作品」のリンクが混ざるので対象外。
    return NETFLIX_PATH.test(pathname) && !searchParams.has('jbv')
      ? 'netflix'
      : null;
  }
  if (hostname === 'www.amazon.co.jp') {
    return AMAZON_PATH.test(pathname) ? 'prime' : null;
  }
  if (hostname === 'www.primevideo.com') {
    return PRIMEVIDEO_PATH.test(pathname) ? 'prime' : null;
  }
  return null;
}

/**
 * 一度に消える件数が不自然に多いか。
 * 読み込み途中の一覧を送ると、同期 API は載っていない作品を削除してしまうため、
 * 自動同期ではこの場合に送信を保留する。
 */
export function isSuspiciousRemoval(removed: number): boolean {
  return removed > 5;
}
