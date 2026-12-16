// マイリスト画面が開かれたのを検知し、auto-sync.js を注入する。
// 収集結果を受け取って API に送るのもここ（ページ側からの fetch は CORS に阻まれるため）。

import { pairRenamed, type SyncWatchlistRequest } from '@netflix-deadline/shared';
import { getWatchlist, loadSettings, postSync } from './api';
import {
  EXTERNAL_HASH,
  type AutoSyncMessage,
  type AutoSyncReply,
  type LastAutoSync,
  type LastAutoSyncs,
} from './messages';
import { isSuspiciousRemoval, myListService } from './mylist';

const SERVICE_NAME = { netflix: 'Netflix', prime: 'Prime Video' } as const;

// 外部から開かれたタブ。ページ側が fragment を消すことがあるので最初に見た時点で覚える
const externalTabs = new Set<number>();
chrome.tabs.onRemoved.addListener((tabId) => externalTabs.delete(tabId));

// Netflix はページ内遷移（pushState）で画面が変わるため、
// status だけでなく url の変化も見る。重複注入は auto-sync.ts 側で弾く。
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' && !info.url) return;
  if (!myListService(tab.url)) return;
  if (tab.url?.endsWith(EXTERNAL_HASH)) externalTabs.add(tabId);
  const external = externalTabs.has(tabId);
  if (!external && !(await loadSettings())) return;
  try {
    if (external) {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          globalThis.__miosameExternal = true;
        },
      });
    }
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['auto-sync.js'],
    });
  } catch (e) {
    // 注入前にタブが閉じられた・別ページへ移った場合など
    console.warn('[auto-sync] 注入できませんでした:', e);
  }
});

// Prime のウォッチリストは、触っていなくても数件が表示されたりされなかったりする。
// 表示されない状態がこの日数続くまでは、外されたとみなさない。
const GRACE_DAYS = 21;

/** 一覧に無い作品を、まだ残すもの（keep）と外されたとみなすもの（expired）に分ける */
async function splitByGrace<T extends { externalId: string }>(absent: T[]) {
  const { primeMissingSince = {} } = (await chrome.storage.local.get('primeMissingSince')) as {
    primeMissingSince?: Record<string, number>;
  };
  const now = Date.now();
  // 今回表示された作品は記録から外れ、次に消えたときは数え直しになる
  const since = Object.fromEntries(
    absent.map((i) => [i.externalId, primeMissingSince[i.externalId] ?? now])
  );
  await chrome.storage.local.set({ primeMissingSince: since });
  const isExpired = (i: T) => now - since[i.externalId]! >= GRACE_DAYS * 86_400_000;
  return { keep: absent.filter((i) => !isExpired(i)), expired: absent.filter(isExpired) };
}

interface Outcome extends AutoSyncReply {
  detail?: string;
}

async function autoSync(
  payload: SyncWatchlistRequest,
  diagnostics: AutoSyncMessage['diagnostics']
): Promise<Outcome> {
  const settings = await loadSettings();
  if (!settings) return { status: 'error', message: '拡張機能の接続設定がありません。' };

  const { items } = await getWatchlist(settings);
  const registered = items.filter((i) => i.service === payload.service);
  const existing = new Set(registered.map((i) => i.externalId));
  const incoming = new Set(payload.items.map((i) => i.externalId));
  const addedItems = payload.items.filter((i) => !existing.has(i.externalId));
  const missing = registered.filter((i) => !incoming.has(i.externalId));
  // ID や表記が変わっただけの作品は API 側で引き継がれるので、削除に数えない
  const {
    pairs,
    missing: absentItems,
    added: newItems,
  } = pairRenamed(missing, addedItems);
  const { keep, expired: removedItems } =
    payload.service === 'prime'
      ? await splitByGrace(absentItems)
      : { keep: [], expired: absentItems };
  const removed = removedItems.length;

  const list = (heading: string, titles: string[]) =>
    titles.length ? `\n\n${heading}:\n${titles.map((t) => `・${t}`).join('\n')}` : '';
  const keptNote = keep.length ? `・表示されない ${keep.length} 件は残しています` : '';
  const keptList = list(`表示されないが残している作品（${GRACE_DAYS}日続いたら削除）`, keep.map((i) => i.title));
  const unreadable = diagnostics.unreadable ?? [];
  // 表示のゆれにしては多すぎる＝画面の変更などで一覧を読めていない
  const tooManyAbsent = keep.length > 5 && keep.length > existing.size / 4;
  if (
    isSuspiciousRemoval(removed) ||
    (removed > 0 && unreadable.length > 0) ||
    tooManyAbsent
  ) {
    return {
      status: 'hold',
      message:
        `${absentItems.length} 件が削除扱いになるため自動同期を保留しました。` +
        `拡張機能のアイコンを押して作品名を確認してください。`,
      detail:
        `登録済み ${existing.size} 件 / 今回の読み取り ${incoming.size} 件 / ID変更 ${pairs.length} 件\n` +
        (diagnostics.firstPass === undefined
          ? ''
          : `読み取り内訳: 下り ${diagnostics.firstPass} 件 / 上りで追加 ${incoming.size - diagnostics.firstPass} 件\n`) +
        `正しければ、マイリスト画面で「マイリストを同期」を押すと反映されます。` +
        list('削除扱いになる作品', absentItems.map((i) => i.title)) +
        list('新しく追加される作品', newItems.map((i) => i.title)) +
        list('リンクを認識できなかった作品', unreadable),
    };
  }
  if (addedItems.length === 0 && removed === 0) {
    return {
      status: 'ok',
      message: `変更なし（${incoming.size} 件${keptNote}）`,
      detail: keptList.trim(),
    };
  }
  // API は送られた一覧に無い作品を削除するので、残す作品も一覧に含めて送る
  const res = await postSync(settings, {
    ...payload,
    items: [
      ...payload.items,
      ...keep.map(({ service, externalId, title, entityType }) => ({
        service,
        externalId,
        title,
        entityType,
      })),
    ],
  });
  // 誤って消えたときに気付けるよう、削除した作品名はシェルのログにも残す（自動同期では最大 5 件）
  const removedTitles = removedItems.map((i) => i.title).join('、');
  return {
    status: 'ok',
    message:
      `同期しました（新規 ${res.added} 件 / 削除 ${res.removed} 件${keptNote}）` +
      (removedTitles && ` 削除: ${removedTitles}`),
    detail: (
      list('削除した作品', removedItems.map((i) => i.title)) +
      list('追加した作品', newItems.map((i) => i.title)) +
      keptList
    ).trim(),
  };
}

chrome.runtime.onMessage.addListener(
  (msg: AutoSyncMessage, _sender, sendResponse: (r: AutoSyncReply) => void) => {
    if (msg.type !== 'auto-sync') return;
    autoSync(msg.payload, msg.diagnostics)
      .catch((e: unknown): Outcome => ({
        status: 'error',
        message: `同期エラー: ${e instanceof Error ? e.message : String(e)}`,
      }))
      .then(async ({ status, message, detail }) => {
        const last: LastAutoSync = {
          at: Date.now(),
          message: `${SERVICE_NAME[msg.payload.service]}: ${message}`,
          detail,
        };
        const { lastAutoSyncs } = await chrome.storage.local.get('lastAutoSyncs');
        await chrome.storage.local.set({
          lastAutoSyncs: {
            ...(lastAutoSyncs as LastAutoSyncs | undefined),
            [msg.payload.service]: last,
          } satisfies LastAutoSyncs,
        });
        // 以前の形式（1 件だけ保持）は不要なので消す
        await chrome.storage.local.remove('lastAutoSync');
        sendResponse({ status, message });
      });
    return true; // 非同期で応答する
  }
);
