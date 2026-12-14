# MIOSAME 拡張機能

Netflix / Prime のマイリストを MIOSAME（netflix-deadline）の API に同期する Chrome 拡張機能。

## ビルド

リポジトリルートで:

```bash
npm install
npm run build -w @netflix-deadline/extension
```

`apps/extension/dist/` にビルド成果物が出力される。

## Chrome への読み込み

1. `chrome://extensions` を開く
2. 右上「デベロッパーモード」を ON
3. 「パッケージ化されていない拡張機能を読み込む」→ `apps/extension/dist` フォルダを選択

## 使い方

1. 拡張アイコン → ポップアップを開く
2. API URL とペアリングトークンを入力して「設定保存」
   - 開発: `http://localhost:8787` / `dev-token-abc123`
3. Netflix マイリスト（`netflix.com/browse/my-list`）または
   Prime ウォッチリスト（`primevideo.com` のウォッチリスト）を開く
   - 開くだけで自動的に同期される。結果は画面右下とポップアップに表示される
   - 一覧は画面に一部しか描画されないため、自動スクロールで全件収集する（数十秒）。
     Netflix は「マイNetflix」画面の「マイリスト」行を右矢印で一周させる

新規作品の配信終了日は毎時の cron が取得する。すぐ欲しいときはポップアップの「突き合わせ」を押す。

### 自動同期が送信しないケース

同期 API は「送られた一覧に無い作品を削除する」ため、一覧が不完全な可能性があるときは送信しない。

- 収集中にクリック・スクロール・キー操作をした → 中断（開き直すと再実行）
- 収集中に別ページへ移動した → 中断 / タブを裏に回した → 再表示後に最初からやり直す
- Netflix の「マイリスト」行が見つからない、または一周し切れなかった → 送信しない
- 6 件以上が削除になる（ID や「(字幕版)」等の表記だけ変わったものは数えない） → 保留。ポップアップに出る作品名を確認し、
  正しければ「マイリストを同期」を手動で押す
- `/watchlist/movie` などの絞り込み表示、Netflix の作品詳細モーダル表示中 → 対象外

対象 URL の判定は `src/mylist.ts` にある。

## 開発

```bash
npm run dev -w @netflix-deadline/extension
```

ファイル変更を監視して自動で再ビルドする（ただし Chrome 側は「リロード」を手動で押す必要あり）。
