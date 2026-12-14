// マイリスト画面が開かれたのを検知し、auto-sync.js を注入する。
// 収集結果を受け取って API に送るのもここ（ページ側からの fetch は CORS に阻まれるため）。

import { pairRenamed, type SyncWatchlistRequest } from '@netflix-deadline/shared';
import { getWatchlist, loadSettings, postSync } from './api';
import type { AutoSyncMessage, AutoSyncReply, LastAutoSync } from './messages';
import { isSuspiciousRemoval, myListService } from './mylist';

const SERVICE_NAME = { netflix: 'Netflix', prime: 'Prime Video' } as const;

// Netflix はページ内遷移（pushState）で画面が変わるため、
// status だけでなく url の変化も見る。重複注入は auto-sync.ts 側で弾く。
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' && !info.url) return;
  if (!myListService(tab.url)) return;
  if (!(await loadSettings())) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['auto-sync.js'],
    });
  } catch (e) {
    // 注入前にタブが閉じられた・別ページへ移った場合など
    console.warn('[auto-sync] 注入できませんでした:', e);
  }
});

interface Outcome {
  message: string;
  detail?: string;
}

async function autoSync(
  payload: SyncWatchlistRequest,
  diagnostics: AutoSyncMessage['diagnostics']
): Promise<Outcome> {
  const settings = await loadSettings();
  if (!settings) return { message: '拡張機能の接続設定がありません。' };

  const { items } = await getWatchlist(settings);
  const registered = items.filter((i) => i.service === payload.service);
  const existing = new Set(registered.map((i) => i.externalId));
  const incoming = new Set(payload.items.map((i) => i.externalId));
  const addedItems = payload.items.filter((i) => !existing.has(i.externalId));
  const missing = registered.filter((i) => !incoming.has(i.externalId));
  // ID や表記が変わっただけの作品は API 側で引き継がれるので、削除に数えない
  const {
    pairs,
    missing: removedItems,
    added: newItems,
  } = pairRenamed(missing, addedItems);
  const removed = removedItems.length;

  if (addedItems.length === 0 && missing.length === 0) return { message: `変更なし（${incoming.size} 件）` };
  const unreadable = diagnostics.unreadable ?? [];
  if (isSuspiciousRemoval(removed) || (removed > 0 && unreadable.length > 0)) {
    const list = (heading: string, titles: string[]) =>
      titles.length ? `\n\n${heading}:\n${titles.map((t) => `・${t}`).join('\n')}` : '';
    return {
      message:
        `${removed} 件が削除扱いになるため自動同期を保留しました。` +
        `拡張機能のアイコンを押して作品名を確認してください。`,
      detail:
        `登録済み ${existing.size} 件 / 今回の読み取り ${incoming.size} 件 / ID変更 ${pairs.length} 件\n` +
        (diagnostics.firstPass === undefined
          ? ''
          : `読み取り内訳: 下り ${diagnostics.firstPass} 件 / 上りで追加 ${incoming.size - diagnostics.firstPass} 件\n`) +
        `正しければ、マイリスト画面で「マイリストを同期」を押すと反映されます。` +
        list('削除扱いになる作品', removedItems.map((i) => i.title)) +
        list('新しく追加される作品', newItems.map((i) => i.title)) +
        list('リンクを認識できなかった作品', unreadable),
    };
  }
  const res = await postSync(settings, payload);
  return { message: `同期しました（新規 ${res.added} 件 / 削除 ${res.removed} 件）` };
}

chrome.runtime.onMessage.addListener(
  (msg: AutoSyncMessage, _sender, sendResponse: (r: AutoSyncReply) => void) => {
    if (msg.type !== 'auto-sync') return;
    autoSync(msg.payload, msg.diagnostics)
      .catch((e: unknown): Outcome => ({
        message: `同期エラー: ${e instanceof Error ? e.message : String(e)}`,
      }))
      .then(async ({ message, detail }) => {
        const last: LastAutoSync = {
          at: Date.now(),
          message: `${SERVICE_NAME[msg.payload.service]}: ${message}`,
          detail,
        };
        await chrome.storage.local.set({ lastAutoSync: last });
        sendResponse({ message });
      });
    return true; // 非同期で応答する
  }
);
