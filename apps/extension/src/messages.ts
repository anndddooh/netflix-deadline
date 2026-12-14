import type { SyncWatchlistRequest } from '@netflix-deadline/shared';
import type { ScrapeResult } from './scraper';

/** auto-sync.ts（ページ側）→ background.ts */
export interface AutoSyncMessage {
  type: 'auto-sync';
  payload: SyncWatchlistRequest;
  /** 保留時にポップアップへ出す読み取り状況 */
  diagnostics: ScrapeResult['diagnostics'];
}

/** background.ts → auto-sync.ts */
export interface AutoSyncReply {
  message: string;
}

/** chrome.storage.local の lastAutoSync。ポップアップで直近の結果を表示する */
export interface LastAutoSync {
  at: number;
  message: string;
  /** 保留時のみ: 削除扱いになる作品の一覧 */
  detail?: string;
}
