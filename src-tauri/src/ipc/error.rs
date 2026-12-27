use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// IPCの失敗を表す機械可読な識別子。
///
/// Frontendはこの値で分岐し、`message` の文字列比較を行わない
/// （design-decisions.md 5.3）。再試行可否は各codeから導出する。
///
/// アプリ起動前の失敗（WebView2 Runtimeの欠落、MSIXのPackage Identity）は
/// IPCが成立しないためここに含めない。Mermaid、lowlight、KaTeXの失敗は
/// Frontend内で完結するため含めない。
///
/// 画像の失敗は、resource IDの発行時（IPC command）はここに含む `image*` のcodeで表し、
/// 配信時はcustom image protocolの応答で表す。区分は両者で一致させる（design-decisions.md 5.4）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/types/generated/")]
pub enum ErrorCode {
    /// ワークスペースとして選択したフォルダーへアクセスできない。
    WorkspaceAccessDenied,
    /// ワークスペースのルートが存在しない。移動または削除された場合を含む。
    WorkspaceNotFound,
    /// 対象がワークスペースの境界外を指している（design-decisions.md 7.1）。
    PathOutsideWorkspace,
    /// パスの形式を受け付けられない。代替データストリーム表記、
    /// 末尾のドットや空白、device pathなどが該当する。
    PathRejected,
    /// 展開しようとしたディレクトリへアクセスできない。
    ///
    /// ツリー全体の失敗とせず、該当項目へ表示する（design-decisions.md 6.2）。
    /// ファイル読込の拒否とは対象も表示先も異なるため、`FileAccessDenied` と分ける。
    DirectoryAccessDenied,
    /// 展開しようとしたディレクトリが存在しない。走査後に削除された場合を含む。
    DirectoryNotFound,
    /// 対象のファイルが存在しない。
    FileNotFound,
    /// ファイルへのアクセスが拒否された。
    FileAccessDenied,
    /// 他のプロセスがファイルをロックしている（共有違反）。
    FileLocked,
    /// Markdownが上限（10 MiB）を超えている。
    FileTooLarge,
    /// 未対応または不正な文字コードでデコードできない。推測変換は行わない。
    DecodeFailed,
    /// 画像が許可形式（PNG、JPEG、GIF、WebP、AVIF、BMP、SVG）ではない。
    ///
    /// 判定は拡張子ではなく内容に基づく（design-decisions.md 7.3）。
    ImageUnsupportedFormat,
    /// 画像が上限（32 MiB）を超えている。Markdownの上限とは別の値のため `FileTooLarge` と分ける。
    ImageTooLarge,
    /// 画像のピクセル寸法が上限を超えている。デコード後のメモリを保護する（design-decisions.md 7.3）。
    ImagePixelLimitExceeded,
    /// 画像を読み込めない、またはデコードに失敗した。
    ImageDecodeFailed,
    /// 監視のバッファがあふれ、個別のイベントを取りこぼした。
    WatcherOverflow,
    /// 監視が停止した。ワークスペースの再選択が必要になる場合がある。
    WatcherStopped,
    /// 設定ファイルが壊れており読み取れない。
    SettingsCorrupted,
    /// 設定ファイルへ書き込めない。
    ///
    /// 書込みは変更をまとめてから別スレッドで行うため、変更の操作そのものは失敗させず、
    /// 書込みの失敗としてネイティブダイアログで示す（design-decisions.md 11.1）。
    SettingsSaveFailed,
    /// 「最近使ったフォルダー」のIDが未知である。
    ///
    /// IDはプロセス内でのみ有効な不透明値であり、対応表はRust側が持つ
    /// （design-decisions.md 11.1）。一覧を取り直せば解消するため、
    /// フォルダーそのものが失われた `WorkspaceNotFound` と分ける。
    RecentFolderNotFound,
    ClipboardWriteFailed,
    /// 本文がNUL文字を含み、クリップボードのテキスト形式では途中までしか渡せない。
    ClipboardTextUnsupported,
    /// 外部エディターのIDが未知か、実行ファイルがなくなっている。
    EditorNotFound,
    /// 外部エディターを起動できない。
    EditorLaunchFailed,
    /// 外部エディターとして登録できるのは `.exe` だけである。
    EditorUnsupported,
}

/// IPCの失敗。
///
/// 表示場所（ネイティブダイアログ、プレビュー領域、ツリー項目、文書内要素）は
/// Frontendが呼び出しの文脈から決める。同じcodeでも、タブを開く操作で起きたか
/// ツリーの走査で起きたかによって表示先が変わるためである（design-decisions.md 12）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/types/generated/")]
pub struct IpcError {
    pub code: ErrorCode,
    /// 表示用のメッセージ。現在のUI言語（10.5）で組み立てる。
    ///
    /// Rust側が言語を持つのは、ネイティブメニューとネイティブダイアログの文言を
    /// どのみちRust側が持つためである。IPCが成立しない場面（WebView2 Runtimeの欠落）の
    /// 表示もRust側で行う以上、辞書を両側へ分けると同じ文言が二重になる。
    ///
    /// 言語を切り替える直前に発行した要求の応答は、旧言語のまま届きうる。これは
    /// 受け入れる。エラー表示は一時的であり、同じ操作をやり直せば新しい言語になる。
    /// 応答へ言語を添えてFrontendが捨てる仕組みは、失敗の表示のために往復を増やす
    /// 割に得るものがない。Frontendは `message` の文字列比較で分岐しない。
    ///
    /// ネイティブ絶対パスを含めない。対象を示すときはワークスペースルートからの
    /// 相対パスを使う（design-decisions.md 5.3、7.1）。
    pub message: String,
    /// 補足情報。原因の切り分けに使う。`message` と同じくネイティブ絶対パスを含めない。
    pub detail: Option<String>,
}
