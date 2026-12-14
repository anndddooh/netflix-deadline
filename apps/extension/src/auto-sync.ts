// マイリスト画面に注入され、一覧を収集して background に渡す。
// 途中までの一覧を送ると残りが削除されてしまうので、
// 最後まで収集できたと言えないときは送信せずに中断する。

import type { AutoSyncMessage, AutoSyncReply } from './messages';
import { myListService } from './mylist';
import { scrapeMyList } from './scraper';

type AbortReason = 'left' | 'hidden' | 'user';

declare global {
  // 同じ document に何度注入されても状態を共有する
  // eslint-disable-next-line no-var
  var __miosameAutoSync: { running: boolean; lastMessage: string } | undefined;
}

const SETTLE_MS = 2500;
const SETTLE_TIMEOUT_MS = 30_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let toastTimer: ReturnType<typeof setTimeout> | undefined;

function toast(message: string, autoHide = true) {
  let host = document.getElementById('miosame-toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'miosame-toast';
    host.style.cssText =
      'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;' +
      'max-width:320px;padding:10px 14px;border-radius:6px;pointer-events:none;' +
      'background:#111013;color:#f2ede3;border-left:3px solid #e8503f;' +
      'font:13px/1.6 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4)';
    document.body.append(host);
  }
  host.textContent = `MIOSAME: ${message}`;
  clearTimeout(toastTimer);
  if (autoHide) toastTimer = setTimeout(() => host.remove(), 5000);
}

function hideToast() {
  clearTimeout(toastTimer);
  document.getElementById('miosame-toast')?.remove();
}

/** 非表示タブでは描画が進まず一覧が欠けるため、表示されるまで待つ */
function untilVisible(): Promise<void> {
  if (document.visibilityState === 'visible') return Promise.resolve();
  return new Promise((resolve) => {
    const onChange = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onChange);
      resolve();
    };
    document.addEventListener('visibilitychange', onChange);
  });
}

/** 作品リンクの顔ぶれが一定時間変わらなくなるまで待つ。作品が出なければ false */
async function waitUntilSettled(signal: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let prev = '';
  let since = Date.now();
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const ids = new Set<string>();
    for (const a of document.querySelectorAll('a[href]')) {
      const m = a
        .getAttribute('href')!
        .match(/(?:[?&]jbv=|\/detail\/)([0-9A-Za-z]+)/);
      if (m?.[1]) ids.add(m[1]);
    }
    const sig = [...ids].sort().join();
    if (sig !== prev) {
      prev = sig;
      since = Date.now();
    } else if (sig && Date.now() - since >= SETTLE_MS) {
      return true;
    }
    await sleep(250);
  }
  return false;
}

async function collect() {
  const service = myListService(location.href);
  if (!service) return null;

  const controller = new AbortController();
  const { signal } = controller;
  const abort = (reason: AbortReason) => controller.abort(reason);

  const watcher = setInterval(() => {
    if (myListService(location.href) !== service) abort('left');
  }, 200);
  document.addEventListener(
    'visibilitychange',
    () => document.visibilityState === 'hidden' && abort('hidden'),
    { signal }
  );
  // 自動スクロールで集めるので、ユーザーが操作すると取りこぼす。
  for (const type of ['wheel', 'touchmove', 'mousedown', 'keydown']) {
    window.addEventListener(type, (e) => e.isTrusted && abort('user'), {
      signal,
      capture: true,
      passive: true,
    });
  }
  toast('マイリストを同期中…（操作すると中断します）', false);

  try {
    if (!(await waitUntilSettled(signal))) return { service, items: [], diagnostics: {} };
    const result = await scrapeMyList({ signal });
    signal.throwIfAborted();
    return { service, items: result.items, diagnostics: result.diagnostics };
  } finally {
    clearInterval(watcher);
    controller.abort('left' satisfies AbortReason); // リスナーを外す
  }
}

async function run(state: { lastMessage: string }) {
  for (;;) {
    await untilVisible();
    let collected: Awaited<ReturnType<typeof collect>>;
    try {
      collected = await collect();
    } catch (reason) {
      if (reason === 'hidden') continue; // 再表示されたら最初からやり直す
      if (reason === 'left') return hideToast();
      if (reason === 'user') {
        return toast('操作されたため同期を中断しました。開き直すと再実行します。');
      }
      throw reason;
    }
    if (!collected) return hideToast();
    if (collected.items.length === 0) {
      return toast(
        `${collected.diagnostics.note ?? '作品が見つかりませんでした。'}同期していません。`
      );
    }

    const msg: AutoSyncMessage = {
      type: 'auto-sync',
      payload: {
        service: collected.service,
        items: collected.items,
        scrapedAt: new Date().toISOString(),
      },
      diagnostics: collected.diagnostics,
    };
    const { message } = (await chrome.runtime.sendMessage(msg)) as AutoSyncReply;
    // Netflix は作品詳細を閉じるたびに再実行されるので、同じ結果は繰り返し出さない
    if (message !== state.lastMessage) toast(message);
    else hideToast();
    state.lastMessage = message;
    return;
  }
}

const state = (globalThis.__miosameAutoSync ??= { running: false, lastMessage: '' });
if (!state.running) {
  state.running = true;
  run(state)
    .catch((e: unknown) => {
      console.error('[MIOSAME]', e);
      toast('同期に失敗しました。');
    })
    .finally(() => {
      state.running = false;
    });
}
