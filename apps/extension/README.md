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
   - Prime は一覧が画面に一部しか描画されないため、自動スクロールで全件収集する（数十秒）
   - Netflix は「マイNetflix」画面の「マイリスト」行が一部の作品しか出さないため、
     ページが使っているマイリスト取得 API（pathEvaluator）から全件を読む（数秒）

新規作品の配信終了日は毎時の cron が取得する。すぐ欲しいときはポップアップの「突き合わせ」を押す。

### 定期的に同期する（macOS）

`tools/sync-watchlists.sh` は、Chrome を（必要なら起動して）前面に出し、Netflix と Prime を順に開いて同期させ、
終わったら閉じる。完了は拡張機能がタブのタイトルに出す `MIOSAME:<ok|hold|error>` で検知する。

```bash
tools/sync-watchlists.sh                  # 今すぐ実行
tools/install-sync-schedule.sh 0 20 40    # 毎週日曜 20:40 に実行（曜日 時 分）
tools/install-sync-schedule.sh uninstall  # 解除
```

- Chrome を起動し直すと Netflix のプロフィール選択画面が出る。ポップアップの「Netflix プロフィール名」に
  画面の表示どおりの名前を入れて「設定保存」しておくと、自動で選ぶ
- Chrome のプロフィールは `Default` を使う。拡張機能を別のプロフィールに入れている場合は
  環境変数 `MIOSAME_CHROME_PROFILE` でフォルダ名を指定する（定期実行では `sync-watchlists.sh` の既定値を変える）
- 初回は、Chrome の操作を許可するか macOS に聞かれる
- 画面ロック中は解除されるまで待つ（ロック 1 回につき最大 12 時間）。同期の途中でロックされたら、そのサービスを解除後にやり直す。同期中は 1〜2 分 Chrome が前面に出る
- 画面ロックの解除を待ち始めたら、LINE で知らせる（Web の設定で LINE 連携済みのとき）。
  使うには、Web の設定画面の「ペアリングトークン」をコピーしてから次を実行し、トークンをファイルに置く
  （置かなければ知らせない。トークンを再発行したら置き直す）

  ```bash
  (umask 077; pbpaste > ~/Library/Application\ Support/miosame/token)
  ```

- 保留・失敗したときは通知を出し、ウィンドウを開いたまま残す
- ログ: `~/Library/Logs/miosame-sync.log`

### 自動同期が送信しないケース

同期 API は「送られた一覧に無い作品を削除する」ため、一覧が不完全な可能性があるときは送信しない。

- 収集中にクリック・スクロール・キー操作をした → 中断（開き直すと再実行）
- 収集中に別ページへ移動した → 中断 / タブを裏に回した → 再表示後に最初からやり直す
- Netflix の「マイリスト」行が見つからない、または一周し切れなかった → 送信しない
- 6 件以上が削除になる（ID や「(字幕版)」等の表記だけ変わったものは数えない） → 保留。ポップアップに出る作品名を確認し、
  正しければ「マイリストを同期」を手動で押す
- `/watchlist/movie` などの絞り込み表示、Netflix の作品詳細モーダル表示中 → 対象外

Prime は、触っていなくても数件が表示されたりされなかったりする。そのため表示されなくなった作品はすぐには消さず、
21 日続けて表示されなかったときに削除する（`src/background.ts` の `GRACE_DAYS`）。ポップアップの
「マイリストを同期」はこの猶予を使わず、表示されていない作品をその場で削除する。

対象 URL の判定は `src/mylist.ts` にある。

## 開発

```bash
npm run dev -w @netflix-deadline/extension
```

ファイル変更を監視して自動で再ビルドする（ただし Chrome 側は「リロード」を手動で押す必要あり）。
