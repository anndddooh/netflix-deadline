// chrome.scripting.executeScript({ func }) でページ側に注入されるスクレイパー。
// **完全に自己完結させること**（モジュール外への参照禁止）。
// スパイク（spike-extension/scraper.js）で実証済みのロジックを TypeScript に移植。

import type { ScrapedItem, StreamingService } from '@netflix-deadline/shared';

export interface ScrapeResult {
  service: StreamingService | null;
  scrapedAt: string;
  items: ScrapedItem[];
  diagnostics: {
    scrollIterations?: number;
    /** Prime: 下り（1回目）で集めた件数。上りで増えたなら取りこぼしが起きている */
    firstPass?: number;
    /** Prime: 作品リンクを認識できなかったカードの作品名 */
    unreadable?: string[];
    note?: string;
  };
}

/** signal は自動同期用。中断されると signal.reason を投げる（ポップアップからは渡さない） */
export async function scrapeMyList(
  opts: { signal?: AbortSignal } = {}
): Promise<ScrapeResult> {
  const { signal } = opts;
  const host = location.hostname;
  const result: ScrapeResult = {
    service: null,
    scrapedAt: new Date().toISOString(),
    items: [],
    diagnostics: {},
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // リンクからタイトルを推定（aria-label → img alt → .fallback-text → textContent）
  const titleOf = (a: Element): string => {
    const aria = a.getAttribute('aria-label');
    if (aria) return aria.trim();
    const img = a.querySelector('img[alt]');
    if (img) {
      const alt = (img as HTMLImageElement).alt;
      if (alt) return alt.trim();
    }
    const fb = a.querySelector('.fallback-text');
    if (fb && fb.textContent) return fb.textContent.trim();
    return (a.textContent ?? '').trim();
  };

  // ================= Netflix =================
  if (host.includes('netflix.com')) {
    result.service = 'netflix';
    // 「マイNetflix」画面の「マイリスト」行（横スクロール）だけを対象にする。
    // 他の行やお知らせ欄にも作品リンクがあるため、ページ全体からは拾わない。
    // DOM には前後十数件しか無いので、右矢印で送りながら集める。末尾の次は先頭に戻る。
    const findRow = () =>
      Array.from(
        document.querySelectorAll('[data-uia^="carousel-row-section"]')
      ).find((row) =>
        /^(マイリスト|my list)$/i.test(
          (row.querySelector('h2')?.textContent ?? '')
            .replace(/[\u200b-\u200d\ufeff]/g, '')
            .trim()
        )
      );

    let row = findRow();
    for (let i = 0; !row && i < 60; i++) {
      await sleep(250);
      signal?.throwIfAborted();
      row = findRow();
    }
    if (!row) {
      result.diagnostics.note =
        'Netflix の画面に「マイリスト」の行が見つかりませんでした。';
      return result;
    }
    const listRow = row;

    const map = new Map<string, ScrapedItem>();
    /** 表示中のカードを取り込み、その ID を並び順で返す */
    const collect = (): string[] => {
      const ids: string[] = [];
      for (const a of listRow.querySelectorAll('a[href*="jbv="]')) {
        const id = (a.getAttribute('href') ?? '').match(/[?&]jbv=(\d+)/)?.[1];
        if (!id) continue;
        ids.push(id);
        if (!map.has(id)) {
          map.set(id, { service: 'netflix', externalId: id, title: titleOf(a) });
        }
      }
      return ids;
    };
    const nextButton = () =>
      listRow.querySelector<HTMLButtonElement>(
        '[data-uia="carousel-hawkins-right-button"]'
      );

    const firstId = collect()[0];
    // 全件が1画面に収まるときは矢印が出ない
    let complete = !nextButton();
    let firstLeft = false;
    let stagnant = 0;
    let clicks = 0;
    while (!complete && clicks < 300) {
      const before = map.size;
      const button = nextButton();
      if (!button) break;
      button.click();
      clicks++;

      // カードの並びが 500ms 変わらなくなるまで待つ（最大 4 秒）
      let prev = '';
      let same = 0;
      for (let i = 0; i < 40 && same < 5; i++) {
        await sleep(100);
        signal?.throwIfAborted();
        const ids = collect().join();
        same = ids === prev ? same + 1 : 0;
        prev = ids;
      }

      const firstShown = firstId !== undefined && collect().includes(firstId);
      if (!firstShown) firstLeft = true;
      stagnant = map.size === before ? stagnant + 1 : 0;
      // 先頭が一度消えて再び現れた＝一周した。件数が少なく先頭が消えない場合は、
      // 送っても増えなくなったことで判断する。
      complete = firstShown && stagnant > 0 && (firstLeft || stagnant >= 3);
    }

    result.diagnostics.scrollIterations = clicks;
    if (!complete) {
      result.diagnostics.note = `Netflix のマイリストを最後まで読み取れませんでした（${map.size} 件で中断）。`;
      return result;
    }
    result.items = Array.from(map.values());
    return result;
  }

  // ============ Amazon Prime Video ============
  // ウォッチリストは仮想スクロール（DOM 上は常時 ~50 件）。
  // 最上部から少しずつスクロールしながら、カードが破棄される前に逐次収集する。
  if (host.includes('primevideo.com') || host.includes('amazon.')) {
    result.service = 'prime';
    const map = new Map<string, ScrapedItem>();

    const unreadable = new Set<string>();
    const collect = () => {
      for (const card of document.querySelectorAll('article[data-card-title]')) {
        const readable = Array.from(card.querySelectorAll('a[href]')).some((a) =>
          /\/detail\/[0-9A-Za-z]{8,}/.test(a.getAttribute('href') ?? '')
        );
        const name = card.getAttribute('data-card-title') ?? '';
        if (readable) unreadable.delete(name);
        else unreadable.add(name);
      }
      // おすすめ等が混ざらないよう、一覧のカードがある画面ではその中だけを見る
      const scope = document.querySelector('article[data-card-title]')
        ? 'article[data-card-title] a[href*="/detail/"]'
        : 'a[href*="/detail/"]';
      for (const a of document.querySelectorAll(scope)) {
        const m = (a.getAttribute('href') ?? '').match(
          /\/detail\/([0-9A-Za-z]{8,})/
        );
        if (!m || !m[1]) continue;
        const id = m[1];
        if (map.has(id)) continue;
        const card = a.closest('article[data-testid="card"], article');
        const titleAttr = card?.getAttribute('data-card-title');
        const title = (titleAttr && titleAttr.trim()) || titleOf(a);
        const entityType = card?.getAttribute('data-card-entity-type') ?? null;
        map.set(id, {
          service: 'prime',
          externalId: id,
          title,
          entityType,
        });
      }
    };

    // 描画が落ち着く（1.2 秒変化しない）まで待つ適応待ち（最大 maxMs）。
    // 急ぐと続きの読み込みが間に合わないことがあるので、ゆっくりめにする
    const waitForRender = async (maxMs = 6000) => {
      const deadline = Date.now() + maxMs;
      let prev = '';
      let same = 0;
      while (Date.now() < deadline) {
        await sleep(150);
        signal?.throwIfAborted();
        // 仮想スクロールではリンク数が変わらず中身だけ入れ替わるので、顔ぶれで比べる
        const sig =
          document.documentElement.scrollHeight +
          Array.from(document.querySelectorAll('a[href*="/detail/"]'))
            .map((a) => a.getAttribute('href'))
            .join();
        same = sig === prev ? same + 1 : 0;
        if (same >= 8) return;
        prev = sig;
      }
    };

    const startY = window.scrollY;
    window.scrollTo(0, 0);
    await waitForRender();

    let iterations = 0;
    let stable = 0;
    for (let i = 0; i < 500; i++) {
      signal?.throwIfAborted();
      iterations = i + 1;
      collect();
      const before = map.size;
      window.scrollBy(0, Math.round(window.innerHeight * 0.5));
      await waitForRender();
      collect();
      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 150;
      if (map.size === before && atBottom) {
        stable++;
        if (stable >= 3) break;
        await sleep(1000);
      } else {
        stable = 0;
      }
    }
    collect();
    result.diagnostics.firstPass = map.size;

    // 上りでもう一度集め、描画が間に合わず取りこぼした作品を拾う
    while (window.scrollY > 0) {
      signal?.throwIfAborted();
      const y = window.scrollY;
      window.scrollBy(0, -Math.round(window.innerHeight * 0.5));
      await waitForRender();
      collect();
      if (window.scrollY >= y) break;
    }
    window.scrollTo(0, startY);
    result.diagnostics.unreadable = Array.from(unreadable);

    result.items = Array.from(map.values());
    result.diagnostics.scrollIterations = iterations;
    return result;
  }

  result.diagnostics.note =
    'Netflix でも Prime でもないページです。マイリストページで実行してください。';
  return result;
}
