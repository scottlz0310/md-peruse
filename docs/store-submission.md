# Microsoft Store 提出の手順書

`md-peruse` を Microsoft Store へ提出するための手順書である。初回は手動で提出し、審査に通ったあとは Submission API による自動提出へ移る（方針の根拠は [design-decisions.md](./design-decisions.md) 13.7）。Store の画面名や項目は変わりうるため、画面上の最新の表示を優先する。

先行する2つのリポジトリの提出経験（[PhotoGeoExplorer](https://github.com/scottlz0310/PhotoGeoExplorer)、[cloud-migrator](https://github.com/scottlz0310/cloud-migrator)）に学んだ点は、該当する節に書く。

## 1. 方針

| 項目 | 方針 |
| --- | --- |
| 対象アーキテクチャ | x64 のみ。ARM64 は対応外（[design-decisions.md](./design-decisions.md) 3章） |
| 初回の提出 | 準備とレビュー完了後、GitHub Releaseの公開より先に手動提出する。Partner Center の画面で、あなたが入力し、あなたが提出する |
| 初回の公開 | 審査に通っても、自動では公開しない（手動公開）。公開の操作は、初回の提出物と掲載内容を確認してから行う |
| 2回目以降 | Submission API で提出する（パッケージのリリースと、掲載情報だけの更新）。書き込みを伴う実行の前に、手動承認のゲートを置く（読み取りだけの `dry-run` と `inspect` は、承認のない `store-readonly` で動く。9.1、9.4）。リリースの流れ（版上げ、タグ、GitHub Release、`Package`、Store への提出）は、`release-automate` で自動化する（9.7） |
| 掲載素材（画像、説明文） | ローカルで用意する（イラストの生成を含む）。リポジトリへは、確定した素材と一覧だけを置く（6章） |
| Partner Center の登録内容との照合 | ローカルで行う（2章の項目） |
| 実機での確認（MSIX） | ローカルで行う（8章） |

## 2. 提出前の停止条件

次がすべて揃うまで、Partner Center の提出画面で保存・提出を進めない。

- [ ] Partner Center の `md-peruse` の予約と、`packaging/Package.appxmanifest.template` の Identity が一致している（Name `scottlz0310.md-peruse`、Publisher `CN=39FB3D39-1F1A-4B82-B081-47469FD12CA6`、PublisherDisplayName `scottlz0310`。Store ID `9P35BW61FN4W`。[design-decisions.md](./design-decisions.md) 13.1）
- [ ] 提出する MSIX は、リリースのコミット（タグ）で動かした `Package` ワークフローが生成した artifact であり、同じ実行で WACK の `OVERALL_RESULT` が `PASS` になっている。必須テストはすべて PASS で、FAIL は [design-decisions.md](./design-decisions.md) 13.3 に記録した任意テスト「Blocked executables」の1件だけである（3章）
- [ ] MSIX の SHA-256 を記録している（3章）
- [ ] プライバシーポリシーの URL（GitHub Pages）が、HTTPS で HTTP 200 を返す（5章。Pages の設定と、最初の公開が済んでいる）
- [ ] 掲載情報（説明、スクリーンショット、年齢区分、言語）が揃っている（6章）
- [ ] 審査ノート（Notes for certification）と、制限付き Capability（`runFullTrust`）の用途の説明（Restricted capabilities）を用意している（7章）
- [ ] 市場、価格（無料）、公開の方法（手動公開）を、あなたが確認した

## 3. 提出物の同一性

「Store へ出す提出物」と「CI で検証した成果物」を同じものにするため、提出物は、**リリースのタグ（`vMAJOR.MINOR.PATCH`）のコミットで動かした `Package` ワークフローの artifact**（`md-peruse-msix-x64`）とする。手元でビルドし直した MSIX は提出しない。MSIX はビルドごとにバイト列が変わるため、ビルドし直すと、WACK を通したものと別の成果物になる。

1. タグを push してから、Actions の `Package` で「Run workflow」を押し、**そのタグを選んで**動かす（タグの push だけでは `Package` は起動しない。9.7）。MSIX の生成、署名（開発用の自己署名）、WACK、`.msixupload` の作成、SHA-256 の記録、artifact の保存まで行う。通常は、9.7 のリリースの流れ（`release.yml`）がこれを自動で行う。この手順は、API が使えないときの手動の経路である。
2. 実行の結果を確認する。`WACK OVERALL_RESULT: PASS` で、全工程が成功している。
3. artifact `md-peruse-msix-x64` をダウンロードし、`SHA256SUMS.txt` と、ダウンロードした `.msix` と `.msixupload` の SHA-256 が、それぞれ一致することを確認する。
4. `.msixupload` を、Partner Center へアップロードする。
5. 11章の記録表へ、実行の URL、コミットの SHA、`.msix` と `.msixupload` の SHA-256 を書く。

開発用の自己署名は、Store の配布には使われない。Partner Center が、提出された MSIX を Store の証明書で署名し直す。このため、署名の違いは、成果物の同一性を損なわない。

アップロードの形式は、`.msixupload` を使う。Microsoft の案内（[Upload MSIX app packages](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/upload-app-packages)）は、Windows 10 以降の提出では、`.msix` より `.msixupload`（または `.appxupload`）のアップロードを推奨している。`.msixupload` は、MSIX とシンボルファイルを同梱する ZIP で、シンボル（PDB）は、Partner Center のクラッシュ分析が、アドレスを読めるスタックトレースへ直すために使う。`.msix` だけを出すと、シンボルが失われる。

`winapp` が出力する `.msix` には、Visual Studio のような `.msixupload` の作成機能がない。そこで、`scripts/pack-msixupload.ps1` が、**WACK を通した `.msix` に手を加えず（再ビルドも再署名もしない）、外側を ZIP で包む**。`Package` ワークフローは、WACK の後にこれを実行する（Issue #144）。

```text
md-peruse_<version>_x64.msixupload（実体は ZIP）
├── md-peruse_<version>_x64.msix    ← winapp の出力そのもの（WACK を通したもの）
└── md-peruse_<version>_x64.appxsym ← リリースビルドの md_peruse.pdb を1つ含む ZIP
```

- 内側の `.msix` の SHA-256 が、元のファイルと一致することを、スクリプトが検査し、食い違えば失敗する。外側の `.msixupload` は別の SHA-256 になる。記録表には、両方を書く。
- PDB（`src-tauri/target/x86_64-pc-windows-msvc/release/md_peruse.pdb`）には、`Cargo.toml` の `[profile.release]` の `debug = "line-tables-only"` で、関数名と行番号を入れる。v0.4.0 までは `debug` の指定がなく、md-peruse 自身の関数が 1 つも入っていなかった（2026-12-28 に、公開した v0.4.0 の PDB を調べて確認）。PDB が出ることと、Partner Center に受理されることは、中身が足りることを意味しない。
- 包む前に、`scripts/check-symbols.ps1` が、PDB が MSIX の中の実行ファイルと対になっていることと、md-peruse 自身の関数の名前と行番号が入っていることを検査し、足りなければ失敗する。Partner Center のスタックトレースに関数名が出ることは、実際のクラッシュのデータが出てから確認する（[#272](https://github.com/scottlz0310/md-peruse/issues/272)）。
- シンボルファイルの拡張子は `.appxsym` にした。Microsoft の資料は `.appxsym` を説明しており、MSIX 向けに `.msixsym` とする記述もある。スクリプトの `-SymbolExtension` で変えられる。
- Partner Center は、この手作りの `.msixupload`（ZIP の構成、シンボルの名前）を、受理した（2026-10-03 の初回の提出で `Validated`。2026-10-04 の API による提出〔v0.1.1〕でも、パッケージは `Uploaded` になった）。受け付けられない、または警告が出るときの退路として、`.msix` だけを提出できる（artifact には、`.msix` も入っている）。シンボルが認識されたかの確認は、実際のクラッシュのデータが出てから、クラッシュ分析で行う（[#272](https://github.com/scottlz0310/md-peruse/issues/272)）。

## 4. バージョンとタグ

- 製品のバージョンの正本は `package.json` である。`bun run check:versions` が、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock` との一致と、タグ実行ではタグの版との一致を検査する。
- MSIX の Package Version は、`MAJOR.MINOR.PATCH.0` である。第4要素は Store の予約により常に 0 とする。
- 提出済みのバージョンより大きい版でなければ、次の提出はできない。差戻しの再提出でも、同じバージョンのままでは出せない（10章）。

## 5. プライバシーポリシーの提示先

本文の正本は [privacy-policy.md](./privacy-policy.md) である。公開は GitHub Pages で行い、Partner Center の「プライバシーポリシーの URL」には、次を入れる。

```text
https://scottlz0310.github.io/md-peruse/privacy-policy.html
```

ルートの `https://scottlz0310.github.io/md-peruse/` も、同じページへ転送する。

**公開の仕組み。** `scripts/build-pages.ts` が、`docs/privacy-policy.md` から HTML を生成し（`bun run build:pages`。出力は `site/`。コミットしない）、`.github/workflows/pages.yml` が、`main` の更新で公開する（`docs/privacy-policy.md` などの変更のときに動く。手動起動もできる）。本文の正本は Markdown の1か所だけで、HTML に別の本文を持たない。日英の2言語を1ページに並べ、英語の節は `lang="en"` で囲む。

**初回の設定（リポジトリの管理者が行う）。** リポジトリの Settings > Pages で、Source を **GitHub Actions** にする。これを設定していないと、`Pages` ワークフローの公開の job が失敗する。設定後に、`Pages` ワークフローを手動起動して、最初の公開を行う。

入力する前に、ブラウザーで開いて表示を確認し、応答を確かめる。

```powershell
$uri = "https://scottlz0310.github.io/md-peruse/privacy-policy.html"
$response = Invoke-WebRequest -Uri $uri
if ($response.StatusCode -ne 200) { throw "HTTP $($response.StatusCode)" }
```

先行する PhotoGeoExplorer は Cloudflare Pages、cloud-migrator は GitHub Pages で公開している。`md-peruse` は、認証情報などの設定を増やさずに済む GitHub Pages にした。ポリシーを変えるとき（送るイベントや保存する情報が変わるとき）は、`docs/privacy-policy.md` を直して、`main` へ入れる。公開は自動で更新される。

Partner Center のデータ収集の申告は、「データを収集しない」とは申告しない。Store 版は、イベント名だけの5種類のカスタムイベントを送る（[privacy-policy.md](./privacy-policy.md)）。

## 6. 掲載情報

表示例は [サンプル一覧](../examples/README.md)、MSIXの確認済み項目と測定条件は [実機確認記録](./msix-device-verification.md) を参照する。掲載素材は確定前にローカルでレビューする。

掲載素材は、ローカルで用意する。リポジトリへ置くのは、確定した素材と、一覧（CSV）である。

| 項目 | 内容 |
| --- | --- |
| 言語 | 日本語（`ja-jp`）と英語（`en-us`）。マニフェストの `Resource` と合わせる |
| 説明文、機能の一覧、検索語（最大7個） | 実装と一致させる。機能の一覧には、手動の箇条書きの記号を付けない（Store が箇条書きで表示する） |
| スクリーンショット | 1枚以上、3〜4枚を推奨。1920x1080 を推奨（PhotoGeoExplorer は 1186x793、cloud-migrator は 1920x1080 で通過） |
| Store のロゴ | 300x300（原本から縮小する。`assets/app-icon.png` が原本） |
| 年齢区分、カテゴリ | Partner Center の質問票に答える |
| サポートの連絡先 | `https://github.com/scottlz0310/md-peruse/issues` |
| ウェブサイト | リポジトリの URL |

一覧（CSV）の取り扱い（先行する2つのリポジトリの経験）:

- 最初に、Partner Center から、現在の掲載情報をエクスポートし、その形式（`Field`、`ID`、`Type`）を正とする。リポジトリの CSV を、確認なしにインポートで上書きしない。
- UTF-8（BOM あり）と CRLF で保存する。LF だと、行が連結されて無効になる。Excel で開いたまま保存し直さない。
- 画像を含むときは、フォルダー単位でインポートする。CSV 単体では、画像の参照が失敗する（PhotoGeoExplorer の `docs/MicrosoftStore.md`「listingData.csv インポート手順」）。
- インポートするフォルダーは、直下に `listingData.csv` と画像だけを**フラットに**置く。CSV 内の画像の参照は、**選ぶフォルダーの名前**を先頭にした相対パス（例: フォルダー名が `store` なら `store/screenshot1.png`）にする。画像用の入れ子のフォルダーは作らない（cloud-migrator の `docs/assets/store-source/README.md`「CSV の扱い」手順3。`docs/assets/store` を選び、直下に CSV と4画像だけを置き、パスは `store/...` で始める）。
- 提出に使わない原本や下書きは、インポートするフォルダーの外に置く（cloud-migrator は `store-source/` に分けている）。
- Partner Center がエクスポートした CSV にある、一時的な絶対 URL や、申請の識別子は、リポジトリへコピーしない。

素材は、`docs/assets/store/`（Partner Center へそのまま渡せるフォルダー）へ置く。確定するまでは、リポジトリへ入れない。

現在の配置（フォルダー名が `store` なので、CSV の画像の参照は `store/screenshot1.png` 等）:

```text
docs/assets/store/
├── listingData.csv
├── screenshot1.png … screenshot4.png        日本語（ja-jp 列が参照する）
└── screenshot1-en.png … screenshot4-en.png  英語（en-us 列が参照する）
```

#### スクリーンショットの撮り方

日本語版（2026-10-03）と英語版（2026-10-04）は、同じ条件で撮った。画像は実際のアプリの画面で、UI を合成しない。文書は、日本語が `examples/store-demo/`、英語が `examples/store-demo-en/`（`examples/README.md`）。

- **画面**: 100% 表示のディスプレイ（1920x1080）で、ウィンドウを最大化する。作業領域の 1920x1032 を、そのまま撮る（日本語版も同じ寸法）。
- **言語とテーマ**: 「表示」メニュー（英語では View）の「言語」と「テーマ」で切り替える。1・2枚目はダーク、3・4枚目はライト。
- **タブ**: ツリーの項目を**ダブルクリック**して開く（シングルクリックはプレビュー表示で、タブの題名が斜体になる）。1枚目は 01 の 1 タブ、2枚目は 01〜02、3枚目は 01〜03、4枚目は 01〜04 の順に開き、そのつど撮る。
- **マウス**: 本文の空白に置く（ツリーやタブの上に置くと、強調表示が写る）。
- **撮影**: `pwsh scripts/capture-screen.ps1 -Path <出力.png>`。主ディスプレイの作業領域（0,0 から 1920x1032）を PNG で保存する。画面をそのまま撮るので、他のアプリのオーバーレイ（GPU の性能表示など）も写る。撮る前に消すか、ウィンドウだけを `PrintWindow`（`PW_RENDERFULLCONTENT`）で撮って、見えている枠（`DWMWA_EXTENDED_FRAME_BOUNDS`）で切り抜く。2026-12-23 の v0.3.2 の撮り直し（日英 8 枚）は、後者で撮った。
- **後始末**: 言語、テーマ、最後のワークスペース、最近使ったフォルダーは、アプリの設定（`%APPDATA%\com.scottlz0310.md-peruse\settings.json`）に保存される。撮影の前にこのファイルを退避し、アプリを終了してから戻す。
- **反映**: 画像を `docs/assets/store/` に置き、`listingData.csv` の言語の列の画像の参照を差し替える。Partner Center へは、Store Submit（`languages` に反映する言語を、`replace_screenshots` を有効にする。9.4）で送る。画像の順序は、反映後に Partner Center で目で確かめる（`ja-jp` では、手動のインポートで 3 番目と 4 番目が入れ替わったことがある）。

2026-10-03の初回提出までは、画像を `docs/assets/store/store/` の下に置いていた。これは上のフラットな構成とは違い、`docs/assets/store/` を選んでも、CSV の `store/screenshot1.png` が指す画像（選んだフォルダー直下）に当たらない。先例の構成に合わせて、画像をフォルダー直下へ移した。この構成での手動インポートは、2026-10-04に実機で確かめた（下の「公開後の実測」）。

[`listingData.csv`](./assets/store/listingData.csv) は、2026-10-03にパッケージのアップロード後のPartner Centerから取得したエクスポートの形式（`Field`、`ID`、`Type`、`default`、`ja-jp`、`en-us` の6列、454行）に合わせたもの。`ja-jp` へ日本語、`en-us` へ英語を記入し、`default` は空である（エクスポートと同じ構造）。画像は実際のMSIXで撮影した1920×1032 PNGを、言語ごとに4枚収録する。画像参照は、`ja-jp` 列が日本語UIの `store/screenshot1.png`〜`4.png`、`en-us` 列が英語UIの `store/screenshot1-en.png`〜`4-en.png` である（2026-10-03の初回提出では、英語の掲載にも日本語UIの画像を使っていた。英語UIの画像は2026-10-04に加え、Partner Centerへの反映は9.4の初回の実走で行う）。CSVのUTF-8 BOM・CRLFは、専用の `.gitattributes` と `.editorconfig` の設定で保持する。

初回提出（v0.1.0）の入力で分かったこと（2026-10-03）:

- パッケージを追加する前のエクスポート（`default` 列だけ）を基にしたCSVは、パッケージを追加して言語（`ja-jp`、`en-us`）が現れた後は、インポートに失敗した。パッケージを追加した後に、必ずエクスポートし直して、その形式に合わせる。
- 画像参照を含むCSVは、「.csv のアップロード」（CSV 単体）でも、フォルダー用のファイル入力へ個別にファイルを渡す自動操作でも、インポートに失敗した（`ja-jp` の保存途中で止まった）。CSV 単体の失敗は、先例（PhotoGeoExplorer）の記録と一致する。自動操作の失敗は、フォルダーの構造が渡らないためと推測しているが、確かめていない。あなたが手でフォルダーを選ぶインポートは、フラット構成にして通った（下の「公開後の実測」）。
- 初回は、画像参照を空にしたCSVを「.csv のアップロード」で取り込み（エラーなしで完了）、画像は掲載ページの入力欄へ1枚ずつ、字幕は画像ごとの「イメージの字幕の追加」から入力した。複数の画像を一度に渡すと、先頭の1枚だけが登録された。
- 任意のStoreロゴ（9:16のポスターアート、1:1のボックスアート）は登録していない。認定を通った後のStore上の表示で、見え方を確認する。

公開後の実測（2026-10-04。手動の「更新の開始」で作った下書き Submission 2 で確認し、終わったあと、あなたが「送信の削除」で削除した）:

- フラット構成のフォルダー単位のインポート: あなたが `docs/assets/store/` を手で選んで、成功した。取り込みエラーはなく、Store 登録情報の状態は「更新済み」になった。`ja-jp`、`en-us` とも、デスクトップの画像は4枚、字幕は4件で、文章項目は取り込み前と変わらなかった。
- 画像の順序: `ja-jp` で、3番目と4番目の画像が CSV の指定と入れ替わった（3番目がリリースノートの文書、4番目が数式とコード）。`en-us` は CSV どおりだった。画像と字幕の組み合わせは、どちらも正しい。試行は1回で、並び順の決まり方は確かめていない。画像を含むインポートの後は、必ず画面で順序を目視する。
- 公開済みの内容のエクスポートとリポジトリの CSV: 454行、6列で、`Field`、`ID`、`Type` は位置ごとに完全に一致した。文章項目（説明、最新情報、機能、検索語、字幕など）はすべて一致し、差は画像の参照だけだった。エクスポートの画像の参照は、アカウントに紐づく URL（`developer.microsoft.com/en-us/dashboard/apps/…`）になる。リポジトリの CSV は、相対パスのまま保つ。エクスポートしたファイルは申請の ID を含むので、リポジトリへ入れない。

次回以降の掲載情報の更新は、公開済みの内容をエクスポートし直して、このCSVとの差を確かめてから行う。

公開後の保守:

1. 公開された掲載情報をPartner Centerから手動でエクスポートする。
2. 公開済みの内容を正として、リポジトリのCSVを差し替える。`Field`・`ID`・`Type` と言語列はエクスポートに合わせる。一時URLや申請固有の情報を確認し、画像はローカルに揃えて参照を相対パスへ戻す。
3. 以後は必要な変更だけをCSV・画像へ反映し、PRで管理する。エクスポートの取得は自動化しない。
4. 将来の自動提出では、このCSVと画像を掲載情報の正本とし、採用するAPI／CLIに合わせて変換する。現在のCSVだけで自動提出が実装済みとは扱わない。

## 7. 審査ノートと、制限付き Capability の申請

`runFullTrust` は制限付き（restricted）の Capability である。Partner Center には、次の2つの別の入力欄があり、**両方を入力する**。

| 入力欄 | 場所 | 役割 |
| --- | --- | --- |
| Notes for certification（画面名は「認定の注意書き」） | 左メニュー「追加のテスト情報」（`suppinfo/additionaltestinginfo`）の「説明」。申請ではなくアプリ単位で、「Save description」で保存する | 審査員が、アプリを正しく試すための情報（7.1） |
| Restricted capabilities | 申請オプション。パッケージのアップロード前は欄がない（2026-10-03に確認）。v0.1.0 では、アップロード後も欄は現れず、説明を入力しないまま認定を通過した（2026-10-04に確認）。Capability を足す更新では、欄が現れるかを確認する | 制限付き Capability ごとの、用途と必要性の説明。**審査員が承認するかを判断する**（7.2） |

Restricted capabilities の欄は、パッケージが制限付き Capability を宣言していることを Partner Center が検出したときに現れる。ここへの記入が漏れる、または説明が足りないと、Capability が承認されず、認定に失敗する（[Microsoft Learn](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/manage-submission-options)）。承認の確認の分だけ、認定に時間がかかることがある。一度承認されれば、更新の提出では、通常は繰り返さない（Capability を足したときを除く）。承認されなければ、Capability を宣言しないパッケージで出し直すか、指摘を直して、新しい申請で承認を求める。

### 7.1 審査ノート（Notes for certification）

Capability の名前だけでなく、実際の用途と、ユーザーの操作との関係を書く。次は英語のたたき台である。提出の前に、実際の動作と合っているかを確かめる。

```text
md-peruse is a read-only Markdown viewer for Windows. It displays Markdown files and the folder tree the user opens, and never modifies those files.

It uses the runFullTrust capability because it is a packaged desktop application (a Tauri application running in the Windows.FullTrustApplication entry point, hosting WebView2). The process reads only the files and folders that the user explicitly opens (File > Open Folder..., drag and drop, or by opening a .md or .markdown file from File Explorer). It does not declare broadFileSystemAccess. When the user chooses "Open with ..." from the right-click menu, the app starts the selected editor (Notepad, Visual Studio Code if installed, or an .exe file the user has added) with the document path as its only argument. The app makes no network connections, except for opening a link in the user's default browser when the user explicitly clicks it, and for sending five usage events (event names only) to the Microsoft Store measurement platform in the version distributed through the Store. No file paths, file names, or file contents are sent. See the privacy policy for details.

How to test:
1. Install and launch md-peruse.
2. Choose File > Open Folder... and select any folder that contains .md files (a sample folder with Markdown files, including images, tables, math, and diagrams, can be used).
3. Select a file in the tree to view it as a read-only preview. Open a second file to see it in a new tab.
4. In File Explorer, double-click a .md file to open it with md-peruse.
No account or sign-in is required.
```

審査用のアカウントは要らない。審査員が使える Markdown のサンプルが要るかは、提出時に判断する（要るなら、公開リポジトリのサンプルへのリンクを書く）。

### 7.2 Restricted capabilities（`runFullTrust`）

`runFullTrust` の欄に、なぜ宣言が要るのか、どう使うのかを、できるだけ具体的に書く。次は英語のたたき台である。7.1 の内容と矛盾しないようにする。

```text
md-peruse is a packaged desktop application (a Tauri application with a native Rust process that hosts a WebView2 view), launched through the Windows.FullTrustApplication entry point. Packaged classic desktop apps (Win32) cannot run without runFullTrust, so the capability is required for the app to start.

How it is used: the process runs at medium integrity as the signed-in user. It reads only the Markdown and image files and folders that the user explicitly opens (File > Open Folder..., drag and drop, or opening a .md/.markdown file from File Explorer) and watches that folder for changes in order to refresh the preview. It never writes to or modifies those files. It starts another program only when the user chooses an editor from the right-click menu, and passes only the document path. It stores only its own settings (theme, language, window layout, recent folders, external editors the user has added) in its app data folder.

What it does not do: it does not declare broadFileSystemAccess or any other restricted capability, has no background service, does not start with Windows, does not install drivers, and makes no network connection other than opening a link in the default browser when the user clicks it and sending five event names (no paths, file names, or contents) to the Microsoft Store measurement platform in the Store version.
```

## 8. 初回の提出（手動）

1. Partner Center で `md-peruse` のアプリを開き、新しい申請（submission）を作る。
2. **Pricing and availability**: 市場、価格（無料）、可視性、公開の予定（Schedule）を確認する。公開の方法（手動公開）は、7番の Submission options で選ぶ。2026-10-03時点の下書きでは、価格が未設定で、画面に警告が出ている。
3. **Properties**: カテゴリ、個人情報の取り扱いの回答、プライバシーポリシーの URL（5章）、サポートの情報、システム要件（x64のみ対応）を入力する。年齢区分は、次の別ページである。
4. **Age ratings**: IARC の質問票に答える（アプリの種類は「その他のすべてのアプリの種類」）。
5. **Packages**: 3章の `.msixupload` をアップロードする（受け付けられないときは `.msix`）。アップロード後の検証が終わるまで、先へ進まない。Package details で、Identity Name、Publisher、Version、x64、Capability（`runFullTrust` のみ）、警告とエラーを確認する。エラーや、確認できていない警告があれば、提出せず、パッケージを直して、タグを切り直す（10章）。
6. **Store listings**: 掲載の言語は、パッケージのアップロード後に「パッケージでサポートされている言語」として現れる（アップロード前は空。2026-10-03に確認）。6章の内容を、日本語と英語で入力する。プレビューで、言語を切り替えて、画像のぼけ、切り抜き、文字化けを目で確認する。
7. **Submission options と審査ノート**: 次の3つを入力する。入力先は、前の2つが申請オプション、審査ノートは別ページである。
   - **Publishing hold options**: 「Don't publish this submission until I select Publish now」を選ぶ（手動公開。審査に通っても自動で公開しない）
   - **Notes for certification**: 左メニュー「追加のテスト情報」の「説明」へ、7.1 の審査ノートを入力して保存する（資格情報の欄は使わない）
   - **Restricted capabilities**: `runFullTrust` の用途の説明（7.2）。この欄が出ているのに空のまま提出しない
8. 概要のページで、パッケージ、掲載情報、価格と市場、プライバシーポリシー、審査ノートと Restricted capabilities、公開の方法（手動公開）を確認し、**提出の操作は、あなたが行う**。
9. 提出した記録（11章）を残す。

認定（審査）の結果は、通常数日で出る。通ったあと、公開の前に、次を確認する。

- [ ] Store の掲載の表示（プレビュー）に問題がない
- [ ] 初回の提出物と、3章で記録した SHA-256 が一致している
- [ ] あなたが、公開してよいと判断した

公開の操作（Publish now）は、あなたが行う。

## 9. 2回目以降の提出（自動提出）

初回の提出（8章）と審査を終えたので、2回目以降は、Submission API で提出する。方針の根拠は [design-decisions.md](./design-decisions.md) 13.7。提出のツールは `scripts/store/` にある。

### 9.1 方針（2026-10-04に決定）

| 項目 | 決定 |
| --- | --- |
| 方式 | **Submission API を TypeScript（bun）で一本化する。** `msstore` は使わない |
| 理由 | パッケージの差し替えと、掲載情報（文章、スクリーンショット、イラスト）の更新を、同じ仕組みで扱うため。`msstore` の資料（2026-08-30 更新）には、掲載画像のアップロード方法の記載がない。Submission API は、画像を ZIP で送る方法を定めている |
| 提出の種類 | ①**パッケージのリリース**（リリースの流れ〔`release.yml`、9.7〕が動かした `Package` の artifact を、そのコミットの掲載情報と一緒に、1 つの申請として送る）。②**掲載情報だけの更新**（タグ、バージョン上げ、GitHub Release は要らない。パッケージは公開済みのまま） |
| 掲載情報の元 | `docs/assets/store/`（`listingData.csv` と画像）。CSV にある項目のうち、許可リストの項目だけを上書きする。値が空の項目は、申請の値を変えない |
| 既定の動作 | **dry-run**（読み取りだけ。何が変わるかを表示する）。`--apply` を付けたときだけ、書き込む |
| 承認 | 承認（GitHub の Environment `store-production` の必須レビュアー（あなた））を残すのは、**不可逆な操作と、外部への書き込みを伴う作業**（`clone-only`、`draft-only`、`apply`、リリースの `store` ジョブ、Insights API の書き込み）だけ（2026-10-12にあなたが決めた。資格情報は Environment の secret で、承認の前は渡らない）。読み取りだけの `dry-run` と `inspect` は、承認のない Environment `store-readonly` で動く（9.4 ②の2）。`dry-run` で差分を確かめてから、`apply` を別の実行として承認する |
| 公開 | 申請が引き継いだ設定に従う。公開方法を `--publish-mode`（既定 `Manual`）で明示し、申請の設定と違えば止める |

進める順序は、次のとおりとする。

1. **ツール**（`scripts/store/`、テスト、この章）を作る。dry-run で、実際の Partner Center の申請の JSON と突き合わせる。
2. **承認ゲート付きのワークフロー**と、Environment の設定を整える。
3. 最初の実走として、**英語版スクリーンショットの掲載情報だけの更新**を通す。
4. **リリースの流れを `release-automate` で自動化**する（2026-10-04に採用を決定。9.7）。版の更新とリリース PR の作成（Prepare Release）、タグと GitHub Release の公開、`Package`、Store への提出を、1 つの流れにつなぐ。

### 9.2 使い方

```text
bun run store:submit --listing docs/assets/store
```

| オプション | 内容 |
| --- | --- |
| `--listing <フォルダー>` | `listingData.csv` と画像を直下に置いたフォルダー（6章のインポート用フォルダーと同じ） |
| `--languages ja-jp,en-us` | 反映する言語（既定は `ja-jp,en-us`） |
| `--replace-screenshots` | スクリーンショットを、CSV の内容で入れ替える。指定しなければ、画像は変えない |
| `--package <.msixupload>` | パッケージを差し替える。既存のパッケージは `PendingDelete` にする |
| `--publish-mode Manual／Immediate` | 申請が引き継いでいるはずの公開方法。違えば止める。既定は `Manual` |
| `--apply` | 書き込む。指定しなければ dry-run |
| `--no-commit` | `--apply` でも commit せず、下書きのまま止める（初回の確認用） |
| `--inspect` | 読み取りだけ。処理中の申請（無ければ公開済みの申請）を読み、状態と JSON を証跡に残して、`--listing` があれば、掲載情報（CSV）と照合する（画像の順序と字幕とファイル名、取り込みの状態、文章）。`--apply` とは同時に使えない。`apply` の後や、公開の後に、反映を証跡で確かめるために使う（9.8） |
| `--clone-only` | `--apply` と組み合わせる。申請（下書き）を作り、公開済みの申請との違いを表示するだけで止める（更新も commit もしない。初回の確認用） |

認証の値は、環境変数で渡す（GitHub の Environment の secret と変数。値はログに出さない）。

| 名前 | 内容 |
| --- | --- |
| `STORE_PRODUCT_ID` | Store ID（`9P35BW61FN4W`） |
| `AZURE_AD_TENANT_ID` | Entra ID のテナント ID |
| `AZURE_AD_APPLICATION_CLIENT_ID` | Entra ID のアプリのクライアント ID |
| `AZURE_AD_APPLICATION_SECRET` | Entra ID のアプリのシークレット |

名前は、先例の cloud-migrator と同じにした。

実行の流れは、①アプリの情報を読む（処理中の申請があれば止まる）、②公開済みの申請を読んで、変更の計画を作る（変更が無ければ、申請を作らずに終わる）、③（`--apply` のとき）申請を作り、公開済みの申請の複製になっていることを確かめてから更新する（申請ごとに変わる項目を除いて、トップレベルの項目に違いがあれば、更新せずに止まる）、④画像やパッケージがあれば ZIP を SAS URL へアップロードする、⑤commit し、**取り込み（`PreProcessing`）を抜けるまで、状態を読み続ける**（約 10 分が上限。認定の完了までは待たない）。`PreProcessingFailed` などの失敗の状態なら、詳細つきで失敗にする。⑥取り込みの後の申請を読み、掲載情報（CSV）と照合して、結果（画像の順序と字幕とファイル名、取り込みの状態、文章。`--replace-screenshots` のときは、画像の ID が公開済みのものから入れ替わったことも）を、ログと Step Summary に出す。

#### ワークフローから使う

GitHub の Actions の **Store Submit**（`.github/workflows/store-submit.yml`）が、このツールを呼ぶ。手動起動だけで動く。書き込みのモード（`clone-only`、`draft-only`、`apply`）は、起動のたびに Environment `store-production` の承認（必須レビュアー）を求め、承認されるまで、資格情報は使われない。読み取りだけのモード（`dry-run`、`inspect`）は、承認のない `store-readonly` で動く（9.4 ②の2）。

| 入力 | 内容 |
| --- | --- |
| `mode` | `dry-run`（既定。読み取りだけ）／`clone-only`／`draft-only`（更新するが commit しない）／`apply`（提出する）／`inspect`（申請の状態を読んで、CSV と照合する。読み取りだけ） |
| `languages` | 反映する言語（既定は `ja-jp,en-us`） |
| `replace_screenshots` | スクリーンショットを `docs/assets/store/` の内容で入れ替える |
| `publish_mode` | 申請が引き継いでいる公開方法（`Immediate`／`Manual`）。違えば止まる。既定は `Immediate`（2026-10-04 に、公開済みの申請が `Immediate` であることを確認した） |

結果は、実行の Step Summary に出る（何が変わるか、申請の ID と状態）。パッケージ（`.msixupload`）の提出は、このワークフローの対象外とする（GitHub Release との連動で、掲載情報と一緒に出す。9.7）。同時に 2 つの実行が動かないよう、実行は直列にしてある。

### 9.3 運用の規則

- **API で作った申請は、以後 Partner Center の画面で変更しない。** 画面で変更すると、その申請を API で変更も commit もできなくなり、エラーの状態で残ることがある。その場合は、申請を削除して作り直す。
- **処理中の申請（下書き）が残っていると、ツールは止まる。** 自動では消さない。申請の削除は取り消せない操作なので、あなたが内容を確かめて、Partner Center の「送信の削除」で行う。
- 認定の結果と、公開は、Partner Center（とメール）で確認する。公開方法が `Manual` なら、認定の後に、あなたが「今すぐ公開」を押す。
- ログと Step Summary に、シークレットと、署名つきのアップロード URL は出さない。
- **価格は、このツールで変えない。** Partner Center の「価格と提供状況」に「市場ごとの価格のレビュー」が出るアプリは Pricing Version 2 で、API は価格を不明な tier として返す（資料の定め）。申請の JSON をそのまま送り返すため、価格が意図せず変わらないかを、初回に実測で確かめる（9.4 の「初回の実走」）。ツールは、公開済みの申請と作成した申請の価格をログに出し、価格を含むトップレベルの項目に違いがあれば、更新せずに止める。

#### 公開方法を「手動」から「自動」に変える

自動提出の公開方法は、公開済みの申請から引き継がれる。変えるには、Partner Center で、変更なしの提出を 1 回行う。

1. 概要の「製品の更新」の「更新の開始」を押す（公開済みの内容を引き継いだ下書きができる）。
2. 「申請オプション」の「公開の保留オプション」で、「認定されたらすぐに、（または [スケジュール] セクションで選択した日付に）この提出物を公開する」を選び、保存する。
3. 概要に戻り、「送信して認定を受ける」を押す。

以降のすべての申請は、認定の後に自動で公開される（人の確認は、送信前の承認ゲートだけになる）。そのとき、自動提出のツールには `--publish-mode Immediate` を指定する。

### 9.4 あなたが用意するもの

テナント ID、クライアント ID、シークレットは、リポジトリへ書かない。画面の文言は、Partner Center と GitHub の更新で変わることがある（違っていたら、近い項目を探す）。

#### ① Entra ID のアプリを、Partner Center のアカウントに結びつける

Submission API は、Partner Center のアカウントに登録した Entra ID（旧 Azure AD）のアプリの資格情報で呼ぶ。**cloud-migrator が使っているアプリを、そのまま使う**（新しく作らなくてよい。同じ Partner Center のアカウントの製品なので、アプリも同じ）。

1. Partner Center の右上の歯車（アカウント設定）から「ユーザー」を開き、Microsoft Entra アプリケーションの一覧を見る。
2. cloud-migrator 用のアプリが一覧にあり、ロールが **Manager** なら、結びつけは済んでいる。アプリの名前を開き、**テナント ID** と **クライアント ID** が、控えた値と一致することを確かめる。
3. 一覧に無いときだけ、「Microsoft Entra アプリケーションの追加」を押す。ディレクトリにある**既存のアプリ**を選び、**Manager** のロールを付けて保存する。新しいアプリを作るのは、既存のアプリが選べないときに限る。
4. Entra ID のディレクトリとアカウントが関連付いていなければ、アカウント設定の組織のプロファイルで関連付ける（Entra ID のグローバル管理者が必要）。cloud-migrator で API を使えているなら、済んでいる。

**シークレット（キー）**は、GitHub に保存した値を後から読み返せない。cloud-migrator のときに控えた値（`.env`、パスワード マネージャー）を使う。控えが無いときは、同じアプリの画面で「新しいキーの追加」を押す（値は、そのとき 1 回しか表示されない。既存のキーは失効しない）。リポジトリごとにキーを分けると、片方を失効させても、もう片方に影響しない（こちらを勧める）。

#### ② GitHub の Environment `store-production`

**ワークフローを起動する前に**作る。Environment が無いまま起動すると、GitHub が保護の無い Environment を自動で作るため。

1. リポジトリの Settings の「Environments」で「New environment」を押し、名前を `store-production` にする。
2. **Required reviewers** を有効にし、あなた（`scottlz0310`）を指定する。
3. **Prevent self-review** は**オフ**にする。一人で開発しているため、オンだと、起動した本人が承認できず、実行が止まったままになる。
4. **Deployment branches and tags** は「Selected branches and tags」にし、ブランチ `main` だけを追加する（Store Submit は `main` から起動し、release.yml の `store` ジョブも、main への push で動く。タグ `v*` は加えなくてよい。2026-10-04 の v0.1.1 で、`main` だけで動くことを確かめた）。
5. Environment secrets に `AZURE_AD_TENANT_ID`、`AZURE_AD_APPLICATION_CLIENT_ID`、`AZURE_AD_APPLICATION_SECRET` を、Environment variables に `STORE_PRODUCT_ID`（`9P35BW61FN4W`）を登録する。
6. **Allow administrators to bypass configured protection rules** は、オフにすることを勧める。オンだと、リポジトリの管理者が、保護ルール（承認）を迂回できる設定になる。2026-10-04 の時点では、オンのまま運用している（変更は、あなたの判断）。

登録は、画面のほかに、`gh` でもできる。secret は、値を対話で貼り付ける（コマンドの引数に値を書くと、シェルの履歴に残る）。

```text
gh secret set AZURE_AD_TENANT_ID --env store-production --repo scottlz0310/md-peruse
gh secret set AZURE_AD_APPLICATION_CLIENT_ID --env store-production --repo scottlz0310/md-peruse
gh secret set AZURE_AD_APPLICATION_SECRET --env store-production --repo scottlz0310/md-peruse
gh variable set STORE_PRODUCT_ID --env store-production --repo scottlz0310/md-peruse --body 9P35BW61FN4W
```

cloud-migrator の `scripts/Configure-StorePublishing.ps1` は、そのままは使わない。作る Environment がタグ `v*` だけを許可し、必須レビュアーを付けず、`SELLER_ID` を必要とするため、この方針（承認ゲート、`main` から起動）と合わない。

**`SELLER_ID` は要らない。** cloud-migrator が使う `msstore` CLI はセットアップでセラー ID を求めるが、Submission API は、テナント ID、クライアント ID、シークレットで認証し、`applications/{Store ID}` を呼ぶだけで、セラー ID を使わない。cloud-migrator の `.env` から値を移すときも、`SELLER_ID` は登録しなくてよい（登録しても使われない）。

#### ②の2 GitHub の Environment `store-readonly`（承認なし。読み取りだけ）

2026-10-12に、承認を残す基準を「不可逆な操作と、外部への書き込みを伴う作業」に絞ると決めた。読み取りだけの `dry-run` と `inspect`（Store Submit）、`datasets` と `usage-status`（Store Insights）は、この Environment で、承認なしで動く。

**保証の変化**: 以前は「資格情報を使う前に、必ず人が見る」だった（2026-10-04に、この保証を保つため、読み取りも `store-production` の承認を求める方針にした）。`store-readonly` の資格情報は、`store-production` と同じ強さで、書き込みもできる。このため、承認の代わりに、次の3つで、書き込まないことを保つ。

1. **モードの分類をコードに置き、ワークフローと一致することをテストで固定する。** 正本は `scripts/store/insights.ts` の `READ_ONLY_MODES`／`WRITE_MODES` と、`scripts/store/submit.ts` の `READ_ONLY_SUBMIT_MODES`／`WRITE_SUBMIT_MODES`。ワークフローは `read`（`store-readonly`）と `write`（`store-production`）の2ジョブに分け、`scripts/store/workflows.test.ts` が、ジョブの `if`、Environment、`--read-only` の有無、入力の選択肢の漏れと重なりを検査する。
2. **読み取り専用のクライアントが、書き込みを送る前に拒否する。** `StoreClient` の `readOnly` は、トークンの取得と `GET`（署名つき URL からの取得を含む）以外の呼び出し（`POST`、`PUT`、ZIP のアップロード）を、トークンの取得より前に拒否する。読み取りのモードは、常にこのクライアントで動く。`--read-only` のジョブで、書き込みのモードを動かそうとしても、スクリプトが止める（`assertReadOnlyJob`）。
3. **デプロイできるブランチを `main` だけにする。** `main` に入るコードは、あなたのマージ許可と独立したレビューを通る。

**限界**: 資格情報そのものは、書き込みもできる強さのままで、読み取りの保証は、上の3つに依存する（`main` に入るコードが、承認なしで資格情報を使える）。secret が2か所になるので、ローテーションのときは、両方を更新する。将来の候補（未確認）: Partner Center で Report viewer のロールだけを持つ別の Entra アプリを、Insights の読み取りに使い、資格情報そのものを読み取り専用にする。

**作り方**: リポジトリの Settings の「Environments」で、名前を `store-readonly` にして作る。

1. **Required reviewers は付けない**（承認なし）。Wait timer も付けない。
2. **Deployment branches and tags** は「Selected branches and tags」にし、ブランチ `main` だけを追加する。
3. Environment secrets に `AZURE_AD_TENANT_ID`、`AZURE_AD_APPLICATION_CLIENT_ID`、`AZURE_AD_APPLICATION_SECRET` を、Environment variables に `STORE_PRODUCT_ID`（`9P35BW61FN4W`）を登録する。値は `store-production` と同じアプリ（cloud-migrator と共用）のもの。GitHub から secret の値は読めないので、シークレットは、Entra アプリの「証明書とシークレット」で、`store-readonly` 用に新しく発行するとよい（片方が漏れたときに、もう片方を止めずに失効できる）。
4. **確認**: Actions の **Store Insights** で `datasets`（または **Store Submit** で `dry-run`）を動かし、承認を求められずに成功することを確かめる。

2026-10-12に作成した（Required reviewers なし、デプロイは `main` だけ、secrets 3件、variable 1件）。

#### ②の3 日別の利用統計の Dropbox への保存（`store-usage-archive.yml`）

Insights API の繰り返しレポートの最新の `Completed` の実行から、日別の利用統計（`UsageDaily` の CSV）を取り、Dropbox へ保存する。毎日 18:00 JST（手動起動もできる）。`store-readonly`（承認なし）で動く、読み取りだけのジョブ。

**日別の値は、公開の記録に出さない。** このリポジトリは公開で、artifact・ログ・Step Summary は誰でも読める。残すのは、行数・日付の範囲・サイズ・保存先のパスだけ。値は、非公開の Dropbox にだけある。`Store Insights` の `usage-status` も、状態の確認だけで、CSV は取得しない（2026-10-12に、`usage-once` を削除し、`usage-status` の CSV 取得をやめた）。

**書き込み先は Dropbox のアプリ専用フォルダーだけ。** `store-readonly` の Partner Center の資格情報は、書き込みもできる強さだが、このジョブは、読み取り専用のクライアントで動く（②の2）。Dropbox へ書く資格情報は別で、次の2つで範囲を限る。

1. **Dropbox アプリ `md-peruse-insights`**: Scoped App の **App folder** 型で、アプリ専用のフォルダー（Dropbox 上は `アプリ/md-peruse-insights`）の外へは、書けない。スコープは `files.content.write` と `files.content.read` だけ。
2. **コード（`scripts/store/dropbox.ts`）**: 書き込み先を、アプリのフォルダー内の `/usage-daily/` の下の、英数字と `.` `_` `-` `/` だけのパスに限る。範囲外は、トークンを取る前に拒否する。API は、トークンの取得と `files/upload` だけを呼ぶ。

**保存の形**: `/usage-daily/snapshots/usage-daily_<実行の生成時刻>.csv`（例 `usage-daily_20261011T234219Z.csv`）に、CSV の原本をそのまま書く。同じ実行は、同じ名前を上書きするだけ（冪等）。各スナップショットは、直近 30 日分を含み、重なる。生スナップショットが正本。

**統合と概観（写し）**: スナップショットの保存のあとで、次の 2 つを書き直す。どちらも、スナップショットからいつでも作り直せる写しで、公開の記録（ログ・Step Summary・artifact）には、件数だけを出す。フォルダーの一覧（`files.metadata.read`）は使わず、固定のパスだけを読み書きする。

1. `/usage-daily/merged.csv`: 統合した CSV。キーは Date × PackageVersion × Market × DeviceType × SubscriptionName で、同じキーは新しいスナップショットで置き換え（後勝ち）、新しい側に無い過去の行は残す。毎回、これをダウンロードして取り込み、書き戻す（まだ無ければ新規）。壊れていれば、値を含めない例外にして、上書きしない（正本は、すでに保存してある）。
2. `/usage-daily/overview.md`: 人が見る概観。要約、日別の表（直近 30 日）、Mermaid のグラフ（セッション数と DAU）、版別の表、行が無い日。値は全体の集計行（SubscriptionName・DeviceType・Market がすべて `All`）から出す。md-peruse で開いて確かめる。「行が無い日」は、利用が無かった日と取得の欠けを区別できない（Insights は、利用が無い日の行を返さない）。

**対象のレポート**: リポジトリの変数 `STORE_USAGE_REPORT_ID`（`usage-schedule` が作る繰り返しレポートの reportId）。未設定のときは、自動実行は動かない。手動起動では、`report_id` で指定する。完了した実行が無いとき、ジョブは失敗する（失敗の通知で気づく）。繰り返しレポートには、回数の上限がある（Daily 180 回、Weekly 52 回、Monthly 24 回）。使い切る前に、作り直して変数を更新する。

**作り直しに気づくための仕組み**（実行の一覧の応答の `reportGeneratedTime` と `endTime` から計算する。追加の API は要らない。`scripts/store/usage-health.ts`）:

1. **古さ（失敗で通知）**: 最新の完了した実行の生成時刻が、**10 日より前**なら、日次のジョブを失敗させる（GitHub の失敗の通知で気づく）。週次の実行は、通常 7 日以内に新しい実行がある。データの処理（保存・統合・概観）はやり切ったあとで失敗にする。
2. **終了前（警告）**: レポートの終了予定まで、**残り 60 日を切ったら**、警告を出す（失敗にはしない。検証用の短いレポートで、動作確認の実行が失敗しないように）。`overview.md` の「運用状況」、Step Summary、Actions の注釈に出る。

**繰り返しレポートの設定**: `usage-schedule` は、`UsageDaily`（直近 30 日・日次）を、**週次（169 時間ごと）・51 回（約 359 日）**で繰り返すレポートを 1 件作る（2026-10-12 に、ユーザーが週次に決めた。各実行が直近 30 日分を含むので、週次でも日別の欠けは出ない）。**間隔が 7 日ちょうど（168 時間）でなく、7 日 + 1 時間（169 時間）なのは、API の規則のため**: Marketplace 向け API の FAQ のエラー表（[資料](https://learn.microsoft.com/en-us/partner-center/insights/analytics-programmatic-faq)。同じ基盤で、「開始は 4 時間以上先」の規則も一致した）では、間隔が 24〜168 時間のレポートは終了まで 6 か月以内、169〜720 時間なら 1 年以内で、168 時間のままだと 1 年のレポートは作れない。回数は、Weekly の上限（52 回）に、終了予定でも、回数 × 間隔でも 1 年に収まるよう、1 回少ない 51 回にした（約 359 日）。間隔の厳密さより、継続期間（1 年）を優先した。開始は、起動の約 4 時間 10 分後（API が 4 時間以上先を求める）。起動のたびに 1 件増える（1 ユーザー 40 件の上限）ので、作り直すとき以外は起動しない。Step Summary に、`reportId` と終了予定が出る。

**作り直し**（初回の作成も同じ）: `Store Insights` の `usage-schedule` を起動し（Partner Center へ書き込むので承認が要る）、出た `reportId` で、リポジトリの変数 `STORE_USAGE_REPORT_ID` を更新する。古いレポートは、そのまま終わる。各実行は直近 30 日分を含むので、古いレポートが終わってから 30 日以内に、新しいレポートの最初の実行が済めば、データに欠けは出ない。

**作り方**:

1. Dropbox の App Console（`https://www.dropbox.com/developers/apps`）で、**Scoped access**・**App folder** のアプリを作る。
2. **Permissions** で、`files.content.write` と `files.content.read` だけをオンにして、**Submit** する（画面下の黒いバーの Submit は、チェックを変えるまで押せない）。**スコープは、認可した時点の refresh token に固定される**ので、認可は、Submit のあとに行う。
3. 認可の URL（`https://www.dropbox.com/oauth2/authorize?client_id=<APP_KEY>&response_type=code&token_access_type=offline`）を開いて許可し、出た認可コードで、`https://api.dropbox.com/oauth2/token` に `grant_type=authorization_code` を POST して、`refresh_token` を得る（認可コードは 1 回だけ使え、すぐ失効する）。
4. `store-readonly` の secrets に、`DROPBOX_APP_KEY`、`DROPBOX_APP_SECRET`、`DROPBOX_REFRESH_TOKEN` を登録する（値は、標準入力から `gh secret set` へ渡す）。`DROPBOX_REFRESH_TOKEN` は、応答の `refresh_token` の値だけ（引用符の内側。`sl.` で始まる `access_token` ではない）。

**登録の誤りの特定**: Dropbox のトークン取得に失敗（`invalid_grant: refresh token is malformed` など）したとき、失敗の報告に、登録された 3 つの値の**形**（長さ、空白・改行の有無、引用符の有無、英数字と `_` `-` 以外の文字の有無、先頭が `sl.` か）が出る。値そのものは出さない。引用符・改行の混入や、アクセストークンの取り違えを、値を見ずに特定できる。

**限界**: Dropbox の資格情報は、アプリのフォルダー内の読み書きに限られるが、承認なしのジョブが外部へ書く点は、②の2 の限界と同じく、`main` に入るコードの管理に依存する。

#### ③ 初回の実走（確認の手順）

Actions の **Store Submit** で「Run workflow」を押し（ブランチは `main`）、`mode` を選ぶ。`dry-run` と `inspect` は、承認なしで動く。それ以外は承認の待ちになるので、実行の画面の「Review deployments」で承認する。結果は、実行の Step Summary とログに出る。**成功しても失敗しても、証跡（呼び出しのトレース、申請の JSON、PUT の本文と応答）が artifact `store-evidence-*` に残る**（9.8。失敗したときは、まずここを読む）。**下の順に、1 つずつ進める。**

1. **`dry-run`**（読み取りだけ）。成功すれば、Entra ID のアプリの資格情報と権限が正しい。失敗の見分け方:
   - 「アクセス トークンを取得できませんでした（HTTP 400／401）」: テナント ID、クライアント ID、シークレットのどれかが違う（シークレットの期限切れも）。
   - 「Store API のエラー: GET applications/…（HTTP 401／403）」: アプリが、この Partner Center のアカウントに登録されていない、または Manager のロールが無い。
   - 「処理中の申請が残っています」: 下書きが残っている。内容を確かめ、不要なら「送信の削除」で消す。

   文章は公開済みの内容と一致しているはず（6章「公開後の保守」）なので、**「変更はありません」と出れば**、CSV の項目と API の項目の対応が合っている。差が出たら、改行コードなど、CSV と API の値の違いを確かめてから進む。ログの「価格（公開済み）」は、Pricing Version 2 の実測として控える。
2. **`clone-only`**（下書きを作るだけ）。ログの「違い（トップレベル）」が「なし」で、「価格（作成した申請）」が公開済みと同じなら、複製として安全。違いがあれば、`apply` へ進まず、原因を調べる。終わったら、Partner Center で作られた下書きを**見るだけ**にして（画面で変更しない）、「送信の削除」で消す。
3. **`draft-only` と `replace_screenshots`**（今ある画像のまま入れ替えて、commit しない）。更新と ZIP のアップロードまで通す。Partner Center で下書きを開いて、次を見る（変更はしない）。
   - 「価格と提供状況」: 基本価格、市場、無料のままか（Pricing Version 2 で価格が変わっていないか）
   - 年齢区分、プロパティ、パッケージ、申請オプション（公開方法が、期待どおりか）
   - 「Store 登録情報」: 文章と、画像の**順序**（6章のとおり、インポートでは 3 番目と 4 番目が入れ替わったことがある）

   変わっていなければ、「送信の削除」で消す。変わっていれば、`apply` へ進まない。
4. **`apply`**（提出）。`publish_mode` は、公開済みの申請の設定に合わせる（手動公開なら `Manual`。9.3 の手順で自動に変えたなら `Immediate`）。`Manual` のときは、認定の後に、あなたが「今すぐ公開」を押す。

申請の削除は取り消せない操作なので、毎回あなたが行う（9.3）。

### 9.5 実測した引き継ぎ（手動の「更新の開始」）

手動の「更新の開始」で作った下書き（Submission 2）で、公開済みの内容の引き継ぎを読み取りで確かめた（2026-10-04）:

- 引き継がれたもの: 市場（全市場）、表示範囲（一般ユーザー）、見つかりやすさ（検索可）、基本価格（USD）、年齢区分（評価 ID つき、IARC 3+）、プロパティ、パッケージ（v0.1.0.0 の `.msixupload` と対象デバイス）、Store 登録情報、申請オプション（**「今すぐ公開を選択するまで、この提出物を公開しない」**）。「追加のテスト情報」（審査ノート）はアプリ単位で、申請とは別に残る。
- パッケージは、新しい版を出すときに、古いものを「Remove」してアップロードする。段階的な展開と必須の更新のオプションが現れる。
- 下書きの申請が残っていると、先例の自動提出は失敗する（pending submission の検出）。実測用の下書きは、確認後に、あなたが「送信の削除」で削除した。
- これは手動での「更新の開始」の結果である。Submission API の新しい申請は、資料では「直近の公開のコピー」と定められている。
- **Submission API の新しい申請の実測**（2026-10-04、`draft-only` の実走。申請 `1152921505702036626`）: 公開済みの申請との違いは、トップレベルの項目では **`friendlyName`（申請ごとに API が付ける表示名）だけ**だった。価格（`priceId: Free`、`isAdvancedPricingModel: true`、`marketSpecificPricings`）は同じで、`id`・`status`・`fileUploadUrl` のような申請ごとの項目を除く、ほかの項目も同じだった。複製の検査は、この違いを見つけて、更新の前に止まった（検査が意図どおり働いた）。ツールは `friendlyName` を、申請ごとに変わる項目として扱う。止まったときの下書きは残るので、あなたが内容を確かめて、「送信の削除」で消す（9.3）。
- **PUT の実測**（2026-10-04、`draft-only` の 2 回目。申請 `1152921505702036511`）: 複製の検査は通った（違いは「なし」、価格は同じ）が、作成した申請をそのまま PUT すると、API が **HTTP 400**（`InvalidParameterValue`、`AllowTargetFutureDeviceFamilies needs to be initialized for all supported platform, [Desktop, Mobile, Xbox, Holographic]`）で拒否した。申請の `allowTargetFutureDeviceFamilies` が、公開済みも作成した申請も、空のオブジェクト `{}` で、必須の 4 つのデバイス ファミリーが、入っていなかった（次の実走の証跡で確認）。ツールは、PUT の前に、4 つのうち真偽値でないものを、**Desktop は true、ほかは false** に初期化する（このアプリのパッケージは Windows.Desktop だけ。同じ API の同じ症状を、Desktop だけに寄せて直している先例〔tg123/daidai の PR #42〕に合わせた）。すでに真偽値が入っている項目と、必須ではない項目は変えない。初期化した内容は、ログに出し、変更の一覧（計画）には含めない。`allowMicrosoftDecideAppAvailabilityToFutureDeviceFamilies` は変えない。
- **`apply` の実測**（2026-10-04、Store Submit の run 37169465846、`languages=en-us`、`replace_screenshots`、`publish_mode=Immediate`。申請 `1152921505702036867`。証跡は artifact `store-evidence-apply-37169465846-1`）: 成功し、申請は `Certification` に入った。
  - 呼び出し: 申請の作成は HTTP 201、PUT は HTTP 200、ZIP のアップロードは HTTP 201（278,381 バイト）、**commit は HTTP 202**。状態は `CommitStarted`（約 1 分 40 秒、7 回の読み取り）→ `PreProcessing` → `Certification` と進み、commit から約 2 分 20 秒で、取り込みを抜けた。
  - 画像: 取り込みの後、`en-us` の 4 枚は、**ファイル名が ZIP の中のパスのまま**（`images/en-us/01-screenshot1-en.png` から `04-…`）で、**ID が新しく割り当てられた**（公開済みの画像の ID とは重ならない）。公開済みの画像のファイル名は `screenshot1.png` などで、ZIP のパスとは違うので、ファイル名でも、差し替えを見分けられる。`ja-jp` の画像は、ID もファイル名も、変わらなかった。
  - **価格**: PUT の応答だけ、`isAdvancedPricingModel` が `true` から `false` に変わっていた（`draft-only` と同じ）が、**取り込みの後の申請は `true`**（公開済みと同じ）で、`priceId: Free` と `marketSpecificPricings` も同じだった。応答の一時的な値で、価格には影響しない。
  - **デバイス ファミリー**: 取り込みの後は、`allowTargetFutureDeviceFamilies` が、`{}` から、Desktop だけ true（Mobile、Xbox、Holographic は false）に変わった。パッケージ（`md-peruse_0.1.0.0_x64.msixupload`）と、公開方法（`Immediate`）は、変わらなかった。
  - **Partner Center の画面**: commit と取り込みの後は、申請の `en-us` の掲載情報に、英語のスクリーンショットが表示された（ユーザーの確認）。commit の前の `draft-only` では、画面は変更前のままだった（9.8）。

### 9.6 先例から押さえた点

- 処理中の申請（pending submission）があるときは、自動で消さず、失敗にして、人が確認してから対応する。
- 別のバージョンの申請が処理中のときは、上書きしない。
- 実行の再試行は、新しいタグを切らず、同じ実行を再実行する。
- 認証の値や、トークンを、ログへ出さない。
- 先例の PhotoGeoExplorer（`Submit-ToPartnerCenter.ps1`）は Submission API を使い、cloud-migrator は `msstore` を使っている。エンドポイントと呼び出しの順序は、前者に合わせた。

### 9.7 リリースの自動化（release-automate）

リリース（版上げ → タグ → GitHub Release → `Package` → Store）の流れは、あなたの [release-automate](https://github.com/scottlz0310/release-automate)（v2.1.0 以降）の reusable workflow でつなぐ（2026-10-04に決定）。同じ作者の先例 squirrel-notifier が、同じ構成で動いている。

| 段 | ワークフロー | 内容 |
| --- | --- | --- |
| 準備 | Prepare Release（`prepare-release.yml`、手動起動） | 版の更新と CHANGELOG の確定を、Bot（GitHub App）名義のリリース PR（`chore(release): vX.Y.Z`）にする |
| 公開 | Release（`release.yml`、main への push で起動） | リリース PR のマージで、タグと GitHub Release、`Package`、Store への提出を進める |

**版の更新に `tauri` 戦略を使う理由**: md-peruse の版は 4 か所（`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`）にあり、release-automate の既存の戦略（`npm`、`rust` など）は、1 回に 1 種類しか更新できない。release-automate に `tauri` 戦略を加えた（v2.1.0）。更新の前に、3 つのファイルの版が一致していることを確かめ、食い違っていれば何も書き換えずに失敗する（`bun run check:versions` と同じ不変条件）。JSON は版の値の文字列だけを置き換えるので、差分は版の 1 行ずつになる。

#### 準備の手順（Prepare Release）

0. **掲載データを確かめる（必須）**。`docs/assets/store/listingData.csv` の `ReleaseNotes`（「新機能」の文。日本語・英語）が、この版の `CHANGELOG.md` の `[Unreleased]` と同じ内容になっているか、`Description` が今の機能と合っているかを確かめる。古ければ、先に PR で直してマージする。CHANGELOG と同じく、リリースに入れる変更を含む PR ごとに更新しておくのが原則で、この確認は、その取りこぼしを見つけるための最後の関門になる。`ReleaseNotes` が前回のリリース（直近のタグ）から変わっていない、または空のときは、Prepare Release が PR を作らずに止まる（`scripts/check-release-listing.ts`。変わったことだけを検査する。内容の正しさは、あなたが確かめる）。
1. GitHub の Actions で **Prepare Release** を開き、「Run workflow」を押す（ブランチは `main`）。`target_version` に、リリースする版を **`MAJOR.MINOR.PATCH`** で入れる（例: `0.1.1`。先頭に `v` は付けない）。プレリリース版は受け付けない（MSIX の Package Version が 4 つの整数で、プレリリースを持てないため）。
2. Bot 名義で、`chore(release): v0.1.1` という PR が出る。次を確かめる。
   - 4 つのファイル（上記）の差分が、版の 1 行ずつであること。
   - `CHANGELOG.md` の `[Unreleased]` が、`[0.1.1] - 日付` の見出しに確定し、比較リンクが更新されていること。**`[Unreleased]` にこのリリースの変更を書いておく**（空だと、中身のない見出しになる。CHANGELOG の方針どおり、利用者から見える変更だけを書く）。
   - CI（`ci.yml`）が通っていること。
3. 問題がなければ、あなたが **squash** でマージする。マージのコミットの題名（`chore(release): v0.1.1 (#N)`）が、公開の段の起動条件になる。題名を変えない。
4. 取りやめるときは、PR を閉じて、ブランチ `release/v0.1.1` を削除する（Prepare Release を再び実行すれば、作り直せる）。

前提:

- 組織の secret `RELEASE_BOT_CLIENT_ID`（release-automate v3 で旧 `RELEASE_BOT_APP_ID` から変更）と `RELEASE_BOT_PRIVATE_KEY` が、このリポジトリから使えること（旧名での確認は2026-10-04。リポジトリ単位の secret ではなく、組織単位の secret）。リリース Bot の GitHub App がこのリポジトリにインストールされていること。
- 初めて使う前に、Prepare Release を 1 回実行して、PR の内容を確かめ、**マージせずに閉じる**ことを勧める（上記の差分が、実際のファイルで意図どおりになるかを、公開の前に確かめられる）。md-peruse では、2026-10-04 に実施した（PR #160。閉じた）。
- リリース PR は Bot 名義なので、thread-owl の許可リスト（allowlist）に `scottlz0310-release-bot` が無いと、自動レビューに登録できない（`enqueue_review` が `author_not_allowed` を返す）。2026-10-04 に、あなたが許可リストへ追加した。差分は機械的（版の 1 行ずつと、CHANGELOG の見出し）なので、上の確認を人が行えば足りる。

#### 公開の流れ（Release）

リリース PR（`chore(release): vX.Y.Z (#N)`）を main に squash マージすると、Release（`release.yml`）が次の順に動く。リリース PR 以外の main への push では、最初のジョブが skip され、後続も動かない。

| ジョブ | 内容 |
| --- | --- |
| `draft` | release-automate が、マージのコミットにタグ `vX.Y.Z` と、draft の GitHub Release（本文は CHANGELOG）を作る |
| `package` | `Package`（MSIX と WACK）を、このコミットで動かす。ファイルの版がタグと一致することも検査する（`RELEASE_TAG`） |
| `attach` | `.msixupload`、`SHA256SUMS.txt`、WACK の報告書を、draft の Release に添付する。Store に出すものと同じファイル。MSIX は開発用の自己署名で配布に使えないので、添付しない |
| `verify` | Release から再取得して、`Package` の成果物と SHA-256 が一致することを確かめる |
| `finalize` | draft の Release を公開する |
| `store` | Environment `store-production` の**承認**の後に、同じ `.msixupload` と、そのコミットの掲載情報（`docs/assets/store` の `listingData.csv`。画像は入れ替えない）を、1 つの申請として Store へ提出する（`--package`、`--listing`、`--publish-mode Immediate`）。認定の後に、自動で公開される |

タグは `GITHUB_TOKEN` で作られ、`push: tags` の別のワークフローを起動しないので、`Package` は `package.yml` の `workflow_call` で呼ぶ。`package.yml` の `push: tags` の契機は外した（タグの上で手動で動かすときは、Run workflow でタグを選ぶ）。

あなたの操作は、リリース PR のマージと、`store` ジョブの承認（実行画面の「Review deployments」）の 2 つ。承認の前に、Release が公開されていること（`finalize` の成功）と、`verify` が成功していることを確かめる。承認の後は、Partner Center で認定の結果を待つ（9.3）。

失敗したとき:

- 同じ実行の「Re-run failed jobs」で再実行する（新しいタグを切らない）。成功済みのジョブは再実行されず、その出力が引き継がれる。
- `package`（WACK など）が失敗したら、draft の Release とタグが残る。ランナーの障害のような一時的な失敗なら、再実行すればよい（同じコミットの draft は再利用される）。コードやファイルの不具合なら、再実行しても同じコミットを使うので直らない。修正を main に入れ、**次の版**（例: `0.1.2`）で Prepare Release をやり直す。リリース PR のマージで、ファイルの版はすでに `0.1.1` になっているため、同じ版では Prepare Release が失敗する。前の draft の Release とタグ `v0.1.1` は、取り消せない操作なので、あなたが削除する。
- `store` が失敗したら、公開済みの Release は変更されない。原因（処理中の申請が残っている、公開方法が `Immediate` と違う、など。メッセージで分かる）を直し、同じ実行の `store` だけを再実行する。処理中の申請があるときは、内容を確かめて、あなたが「送信の削除」で消す（9.3）。
- 「Re-run all jobs」は、公開済みの Release を検知して、添付・照合・公開・Store を skip する。Store の再提出には使えない。

公開方法が `Immediate` であることが前提。Partner Center の設定が `Manual` に戻っている場合、`store` は申請を作る前に止まる。

#### 実測（v0.1.1、2026-10-04）

最初のリリース（v0.1.1。機能の変更はなく、流れを通しで確かめる版）の実走。すべて成功した。

| 段 | 実行 | 結果 |
| --- | --- | --- |
| Prepare Release | run 37170693376 | リリース PR #169（Bot 名義、+8 −5、5 ファイル） |
| リリース PR のマージ | あなたの squash（`11c9d2c`、02:40:04Z） | release.yml（run 37171758889）が起動 |
| `draft` | 同上 | 12 秒（タグ `v0.1.1`、draft の Release） |
| `package`（MSIX と WACK） | 同上 | 7 分 21 秒（WACK は `PASS`） |
| `attach`、`verify`、`finalize` | 同上 | 5 秒、4 秒、6 秒。マージから Release の公開まで、約 8 分 |
| `store` | 同上 | 承認の後に 4 分 31 秒（`Submission 4`）。ZIP（4,288,845 バイト）は HTTP 201、commit は HTTP 202。commit から取り込みを抜けるまで約 3 分 40 秒。証跡は artifact `store-evidence-release-37171758889-1` |
| 認定と公開 | Partner Center | どちらの申請も、commit から約 1 時間以内に公開された（`Submission 3`: commit 01:56Z、02:54Z の時点で公開済み。`Submission 4`: commit 02:54Z、03:56Z の時点で公開済み。`Immediate`） |

運用で分かったこと:

- **Store Submit と `store` ジョブは、同じ並行実行のグループ `store-submit` を使う**ので、同時には進まない。`store` ジョブが承認の待ちのときに Store Submit を起動すると、その実行は、`store` が終わるまで待たされる（実測: `inspect` の run 37172401310 は、`store` の完了と同時に、承認待ちになった）。承認の画面に、2 つの実行が並ぶことがあるので、承認する実行を取り違えない。待たせたくない実行は、取り消す。
- **処理中の申請があるあいだは、`inspect` は、公開済みでなく、処理中の申請を読む**。公開済みの申請を読みたいときは、公開の後に実行する。承認なしで確かめたいときは、`store` ジョブや `apply` の証跡の `02-published-submission.json`（その時点の公開済みの申請）に、`inspect` と同じ検査（`scripts/store/verify.ts`）を、ローカルで当てられる（2026-10-04 に、`Submission 3` の 26 件で行った）。
- **`[Unreleased]` が空でも、リリースはできる**が、GitHub Release のノートが空になる。今回は、「利用者から見える変更はない」の 1 行を書いて、ノートを埋めた。
- **公開後の Store のページ**: 英語（`hl=en-US`）のページで、英語版のスクリーンショット、英語の説明、最終更新日 2026/10/4、リリース日 2026/10/3 を、日本語（`hl=ja-JP`）のページで、日本語のスクリーンショットと短い説明を、確かめた（ブラウザーで見える範囲。画像は 3 枚目まで）。Store のページに、パッケージの版は出ないので、版は、API の申請（`0.1.1.0`）で確かめる。

### 9.8 証跡（ログと記録）

Store の API は、実走でしか分からない拒否が多い（初回の実走で、`friendlyName` の違いと、デバイス ファミリーの未初期化による HTTP 400 が、続けて見つかった）。実走のたびに、見えない部分を推測して直す往復にならないよう、**成功しても失敗しても、呼び出しの記録と、申請の JSON を残す**。

**残るもの**（`scripts/store/` が `--evidence-dir` のフォルダーへ書く。ワークフローは、実行ごとの artifact にする）:

| ファイル | 内容 |
| --- | --- |
| `00-run-info.json` | 実行の条件（`mode`、オプション、リポジトリ、実行 ID、コミット、ref）。資格情報は含まない |
| `run.log` | 時刻つきの全ログ。API の呼び出しごとのトレース（`[trace]`。メソッド、パス、HTTP の状態コード、所要時間、相関 ID）を含む |
| `01-application.json` | 製品の情報（公開済み、処理中の申請の ID） |
| `02-published-submission.json` | 公開済みの申請の JSON |
| `03-plan.json` | 変更の計画（変更の一覧、ZIP に入れるファイル名とバイト数） |
| `04-created-submission.json` | 作成した申請（下書き）の JSON。公開済みの申請との違いを、この 2 つで比べられる |
| `05-put-request.json` | PUT で送った本文（デバイス ファミリーの初期化などを反映した後）。**PUT が失敗しても残る** |
| `06-put-response.json` | PUT の応答（更新後の申請） |
| `07-upload.json` | ZIP のバイト数と、中身のファイル名とバイト数 |
| `08-commit-response.json` | commit の応答 |
| `09-status-timeline.json` | commit の後、取り込み（`PreProcessing`）を抜けるまでの状態の変化（時刻つき。`statusDetails` を含む） |
| `10-submission-after-ingestion.json` | 取り込みの後の申請の JSON（画像の `fileStatus` と ID、順序） |
| `11-verification.json` | 取り込みの後の申請と、掲載情報（CSV）の照合の結果（検査ごとの、期待と実際） |
| `inspect-submission.json`、`inspect-status.json`、`inspect-verification.json` | `inspect` モードの、読み取った申請と状態、照合の結果 |
| `result.json` | 終了の状態（`mode`、申請の ID、状態） |
| `error.json` | 失敗したときだけ。メッセージ、HTTP の状態コード、**相関 ID**、応答の本文 |

**場所**: 実行の画面の artifact `store-evidence-<mode>-<実行 ID>-<試行>`（Release の流れは `store-evidence-release-…`）。保存期間は **90 日**。同じ内容が、実行のログ（`[trace]` の行）と、Step Summary（結果。失敗したときは、エラー、状態コード、相関 ID、証跡の場所）にも出る。

**記録しないもの**: アクセス トークン、シークレット、テナント ID、クライアント ID、署名つきのアップロード URL（`fileUploadUrl` と、`sig=` の値）。書き出す前に取り除く（`scripts/store/redact.ts`）。**API の応答の本文に埋まった値も取り除く**: 実際の Azure AD の応答は、エラーの本文にテナント ID をそのまま含む（`Tenant '…' not found`）ので、キー名を見るだけでは足りない。取り除きは、2 か所で行う。①**発生源**（`StoreClient` がエラーを作る時点）で、実行時に分かる値（トークン、シークレット、テナント ID、クライアント ID）の完全一致と、形で分かるもの（`sig=`、`Bearer …`、JWT、`client_secret=`）を取り除く。②**全ての出口**（標準エラー、`run.log`、証跡の JSON、Step Summary）で、同じ処理を通す。失敗の報告は、1 つの関数（`reportFailure`）にまとめ、秘密値が出口に出ないことをテストで固定している。リポジトリが公開なので、artifact は、ログインしている誰でも取得できる前提で、申請の JSON（掲載情報、価格、パッケージの情報など、Store の公開情報が中心）だけを入れる。

**失敗したときの読み方**:

1. Step Summary で、エラーと、状態コード、相関 ID を見る。
2. `run.log` の最後のトレースで、どの呼び出しで止まったかを見る。
3. 拒否された PUT なら、`05-put-request.json`（送った本文）と、`04-created-submission.json`（API が返した申請）を比べる。エラーの `target`（例: `allowTargetFutureDeviceFamilies`）の項目を、両方で見る。
4. Microsoft に問い合わせるときは、`error.json` の相関 ID（`MS-CV` など）と、申請の ID、時刻（`run.log`）を伝える。

**画面（Partner Center）と API の見え方は、同じとは限らない**: API で行った変更は、commit するまで、画面に反映されない。`draft-only` の実走（2026-10-04、申請 `1152921505702036713`）では、PUT の応答の画像が、既存 4 枚が `PendingDelete`、新規 4 枚が `PendingUpload`（ID なし）で、Partner Center の画面は、変更前のままだった（ユーザーの確認）。これは API の状態と矛盾しない（資料の手順では、ZIP のアップロードの後に commit して、取り込みが始まる）。commit と取り込みの後（`apply`、申請 `1152921505702036867`）は、画面にも、英語のスクリーンショットが反映された（ユーザーの確認）。画面の見え方では、反映を確かめない。**取り込みの後と公開の後に、API が返す申請の JSON を、CSV と照合して、証跡で確かめる**（`apply` が自動で行う。あとから確かめるときは、`inspect`）。公開された Store のページへの反映は、API の `Published` の後に、別に確かめる。

**反映を証跡で確かめる手順**:

1. `apply` の実行の Step Summary と、artifact の `09-status-timeline.json` で、取り込み（`PreProcessing`）の結果（`Certification` なら成功、`PreProcessingFailed` なら失敗）を見る。
2. `11-verification.json`（Step Summary の照合の表）で、画像の取り込み（すべて `Uploaded` で ID がある）、順序と字幕、ファイル名、文章が、CSV のとおりかを見る。差し替えた言語は、**「screenshot が差し替わった」（ID が、公開済みの画像の ID と、すべて違う）** も見る。`❌` があれば、期待と実際を見て、原因を調べる。
3. 認定と公開は、Partner Center の画面とメールで待つ。公開の後、Store Submit の `mode=inspect`（`--listing` つき）を実行し、公開済みの申請が、CSV のとおりかを、`inspect-verification.json` で確かめる。

**字幕では、差し替えを確かめられない**: 画像を差し替えても、字幕を変えなければ、取り込みの前後で、字幕の照合は同じ結果になる（`en-us` の英語版の差し替えが、これに当たる。公開済みの `en-us` の字幕は、新しい英語の字幕と同じだった）。そのため、照合は、字幕に加えて次を見る。

- **ファイル名**: 画像の `fileName` が、CSV の画像名（`screenshot1-en.png` など）で終わるか。差し替えの前の画像（`screenshot1.png` など）は、ここで ❌ になる。`inspect` を `apply` の前に実行すると、`en-us` が ❌ になるのが、正しい（まだ差し替わっていない）。
- **ID の入れ替わり**（`replace_screenshots` のときだけ）: 取り込みの後の画像の ID が、公開済みの申請の画像の ID と、すべて違うか。取り込みでファイル名が書き換わるかは、実走で確かめていない。ID は、画像ごとに新しく割り当てられるので、ファイル名の書き換えに依らず、差し替えを示す。

**運用**: 実走（`dry-run` を除く）のたびに、結果と、artifact の実行 ID を、ハンドオフの進捗ログに書く。失敗した実走の証跡は、原因を直した PR から、実行 ID で参照する。

提出の API が使えないときは、8章の手動の手順を、そのまま使う。

## 10. 差戻しと認定の失敗

1. Certification report の検出の名前、対象のパッケージ、再現の条件を保存する。
2. 原因を分類する（Required の失敗、Capability の説明の不足、掲載情報の不一致、テスト手順の不足）。
3. 必要な修正をする（コード、マニフェスト、掲載情報、審査ノート、Restricted capabilities の説明）。
4. バージョンを、提出済みより大きくし、新しいタグで `Package` を動かす。WACK を、新しい MSIX で通す。
5. 修正の内容と、新しい SHA-256 を、新しい申請の記録へ紐づける。

同じバージョンと同じ MSIX の再提出はしない。同じ申請の入力を上書きして、証跡を失わない。

## 11. 提出の記録

提出（と、差戻しの再提出）のたびに、次を残す。

| 項目 | 値 |
| --- | --- |
| 作業日時 |  |
| 操作した人 |  |
| Partner Center のアプリ名、Store ID | md-peruse、`9P35BW61FN4W` |
| Submission ID |  |
| パッケージの Version、アーキテクチャ | x64 |
| タグ、コミットの SHA |  |
| `Package` の実行の URL |  |
| MSIX の SHA-256 |  |
| WACK の結果（`OVERALL_RESULT`、報告書の保存先） |  |
| プライバシーポリシーの URL の確認日時と結果 |  |
| 認定の状態、差戻しの内容 |  |
| 公開の方法と、公開の操作をした人 |  |

### 11.1 初回の提出（v0.1.0）の記録

| 項目 | 値 |
| --- | --- |
| 作業日時 | 2026-10-03（提出の時刻は記録していない） |
| 操作した人 | 提出の操作は scottlz0310。入力は Claude in Chrome で行い、各項目はあなたの承認を得て保存した |
| Partner Center のアプリ名、Store ID | md-peruse、`9P35BW61FN4W` |
| Submission ID | `1152921505702030146`（Submission 1） |
| パッケージの Version、アーキテクチャ | 0.1.0.0、x64（Windows.Desktop 10.0.22000.0 以上、言語 ja-jp・en-us） |
| タグ、コミットの SHA | `v0.1.0`、`072d019f30abc1efec2aaf61026d5c8c76e333f6` |
| `Package` の実行の URL | <https://github.com/scottlz0310/md-peruse/actions/runs/37124922688> |
| MSIX の SHA-256 | `.msix`: `A35D303FA57CA1E80F5CF8B9209543A4DDBA1F02AB2B4972B92EC094007CC743`。アップロードした `.msixupload`（4,287,866 バイト）: `A1A35E978ED2155B7129A7D20907C765009B238E8544B6F7874E8DD871E36A55`。どちらも artifact の `SHA256SUMS.txt` と、ダウンロードして再計算した値が一致した |
| WACK の結果（`OVERALL_RESULT`、報告書の保存先） | `OVERALL_RESULT="PASS"`。24テスト中23 PASS、任意テスト（`OPTIONAL="TRUE"`）「Blocked executables」の1件が FAIL で、総合結果には影響しない（`CreateProcessW`、`ShellExecuteW` と `cmd.exe` などの文字列への参照。内訳と原因は [design-decisions.md](./design-decisions.md) 13.3。過去の実行でも同じ）。報告書は artifact `md-peruse-msix-x64` の `wack/wack-report.xml` |
| プライバシーポリシーの URL の確認日時と結果 | 2026-10-03、HTTP 200 |
| 認定の状態、差戻しの内容 | 送信直後の2026-10-03は「認定中」（申請と前処理中まで完了）。その後、認定は通過した（scottlz0310 が Partner Center で確認。通過の日時は記録していない）。差戻しはなかった。認定の過程で、追加の指摘や「Restricted capabilities」の説明の要求はなく、そのまま公開された（scottlz0310 の報告。WACK の任意テスト「Blocked executables」への指摘もなかった）。Partner Center から「Your submission is processed」の通知メールが届いた |
| 公開の方法と、公開の操作をした人 | 手動公開。scottlz0310 が「今すぐ公開」を操作して公開した（操作の日時は記録していない）。2026-10-04に、Partner Center の製品の状態が「Microsoft Store で取り扱い中」（"currently available in the Microsoft Store"）であることと、公開ページ <https://apps.microsoft.com/detail/9P35BW61FN4W> が HTTP 200 を返し、タイトルが「md-peruse - Windows に無料でダウンロードしてインストールする \| Microsoft Store」であることを確認した |

提出時に分かったこと:

- Partner Center は、アップロードしたパッケージのハッシュを表示しない。提出物と検証済みの成果物の一致は、artifact から取り出したファイルを、再ビルドせずにそのままアップロードした手順で担保している。
- `.msixupload`（手作りのZIP、シンボル `.appxsym` 同梱）は、そのまま受理された（Validated）。シンボルが認識されたかの確認は、初回の公開後のクラッシュ分析で行う。
- Package details の Capabilities には、`runFullTrust` のほかに `Microsoft.storeFilter.core.notSupported_8wekyb3d8bbwe` が表示された。マニフェストにはない（Partner Center 側の表示と思われるが、出所は確認していない）。
- 「Restricted capabilities」の入力欄は、パッケージのアップロード後も、申請オプションに現れなかった。v0.1.0 の認定では、説明を求められなかった。求められたら、7.2 の英文を使う。
- 年齢区分の IARC 質問票は、アプリの種類を「その他のすべてのアプリの種類」にして全問「いいえ」とし、IARC 3+（ESRB 全年齢、PEGI 3+、USK 全年齢）になった。公開元の表示名とメールアドレスが IARC と共有される。
- プロパティの個人情報の質問には「はい」と答え、プライバシーポリシーの URL を入れた（Store 版がイベント名だけを Microsoft の計測基盤へ送るため）。

## 12. 初回の公開後に確認すること

- Store の掲載の表示、インストール、起動、ファイルの関連付け、アンインストールを、実機で確認する。2026-10-04に確認した範囲: インストール済みのパッケージは `SignatureKind: Store`（v0.1.0.0、x64、開発モードではない。実体は `C:\Program Files\WindowsApps\scottlz0310.md-peruse_0.1.0.0_x64__r99jq8jxntmym\md-peruse.exe`）。`.md` の関連付けで文書を開くと Store 版が起動し、本文、ツリー、タブ、Mermaid の図、表が表示された。2つ目の文書を開いても同じプロセスのタブで開いた（単一インスタンス）。パッケージ専用の領域が存在する。未確認: Store からのインストール操作そのもの、アンインストール（破壊的なため行っていない）、Store へ送るイベントの観測。
- Partner Center の Usage レポートで、カスタムイベント（5種類）と、パッケージのバージョン別の集計を確認し、反映の遅延と、バージョン別のフィルターの粒度を、計測の定義へ記録する（[design-decisions.md](./design-decisions.md) 11.4。[#21](https://github.com/scottlz0310/md-peruse/issues/21) 段階4）。
- Microsoft の資料で確かめられなかった、診断データの設定との関係（母集団の偏り）を、実データで確かめる。標準Usage指標とSDKのカスタムイベントを分け、集計だけでは判定できない条件は、Microsoftの説明またはサポート回答で確認する。

カスタムイベントの確認は [Store向けカスタムイベントの公開後検証](./store-telemetry-verification.md) に従い、期間・版・フィルター・観測時刻を揃えて記録する。申告とポリシーの更新は完了したが、Partner Centerでのイベント観測は未完了である。申告の入力記録は11.1、計測の読み方と制約は [design-decisions.md](./design-decisions.md) 11.4を正本とする。
