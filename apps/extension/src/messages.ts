import type { SyncWatchlistRequest } from '@netflix-deadline/shared';
import type { ScrapeResult } from './scraper';

/** auto-sync.ts（ページ側）→ background.ts */
export interface AutoSyncMessage {
  type: 'auto-sync';
  payload: SyncWatchlistRequest;
  /** 保留時にポップアップへ出す読み取り状況 */
  diagnostics: ScrapeResult['diagnostics'];
}

/** ok: 同期済み・変更なし / hold: 削除が多く保留 / error: 失敗・中断 */
export type SyncStatus = 'ok' | 'hold' | 'error';

/**
 * この fragment 付きで開かれたタブは外部（tools/sync-watchlists.sh）からの起動とみなし、
 * 結果をタブのタイトル「MIOSAME:<status> <message>」で知らせる。
 */
export const EXTERNAL_HASH = '#miosame-sync';

/** background.ts → auto-sync.ts */
export interface AutoSyncReply {
  status: SyncStatus;
  message: string;
}

/** chrome.storage.local の lastAutoSync。ポップアップで直近の結果を表示する */
export interface LastAutoSync {
  at: number;
  message: string;
  /** 保留時のみ: 削除扱いになる作品の一覧 */
  detail?: string;
}
