import type { StreamingService, SyncWatchlistRequest } from '@netflix-deadline/shared';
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

/** サービスごとの直近の自動同期の結果。ポップアップで表示する */
export interface LastAutoSync {
  at: number;
  message: string;
  /** 削除・追加した作品や、保留時に削除扱いになる作品の一覧 */
  detail?: string;
}

/**
 * chrome.storage.local の lastAutoSyncs。
 * 続けて別のサービスを同期しても、前のサービスの結果（保留の作品一覧など）が消えないよう分けて持つ
 */
export type LastAutoSyncs = Partial<Record<StreamingService, LastAutoSync>>;
