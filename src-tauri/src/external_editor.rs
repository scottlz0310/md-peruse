//! 外部エディターで開く（design-decisions.md「外部エディターで開く」）。
//!
//! Frontendへ渡すのは不透明なIDと表示名だけで、実行ファイルのパスは渡さない。Frontendから
//! 受け取るのもIDと文書のスコープ相対パスだけであり、任意のプログラムや引数を指定する経路を
//! 持たない。文書の書込みは行わず、起動したエディターの終了も待たない。

use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;
use ts_rs::TS;

use crate::i18n::Language;
use crate::ipc::error::ErrorCode;
use crate::ipc::types::{CopyPathFormat, OpenInEditorRequest};
use crate::menu;
use crate::open_folder;
use crate::path_copy::{display_path, resolve_target};
use crate::settings::{MAX_EXTERNAL_EDITORS, RegisteredEditor};
use crate::settings_store::SettingsStore;
use crate::state::{AppState, WorkspaceHandle};

/// 外部エディターの一覧が変わったことを運ぶTauri eventの名前。
pub const EXTERNAL_EDITORS_CHANGED_EVENT: &str = "external-editors-changed";

/// 登録を解除するメニュー項目のIDの前置き。後ろへ、対応表のIDを続ける。
pub const UNREGISTER_ITEM_PREFIX: &str = "unregisterEditor:";

/// 表示名の最大文字数。実行ファイルの情報は長さに制限がなく、メニューの幅を壊しうる。
const MAX_NAME_CHARS: usize = 40;

/// 外部エディターの表示用の1件。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/types/generated/")]
pub struct ExternalEditorView {
    /// 不透明なID。登録している間は変わらず、解除した後は拒否する。
    pub id: String,
    /// 表示名。一覧の中で重複しない。
    pub name: String,
}

/// 外部エディターの一覧が変わったことを運ぶ通知（Tauri event `external-editors-changed`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/types/generated/")]
pub struct ExternalEditorsChangedEvent {
    pub editors: Vec<ExternalEditorView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Preset {
    Notepad,
    VsCode,
}

impl Preset {
    fn id(self) -> &'static str {
        match self {
            Self::Notepad => "notepad",
            Self::VsCode => "vscode",
        }
    }

    fn name(self, language: Language) -> &'static str {
        match (self, language) {
            (Self::Notepad, Language::Ja) => "メモ帳",
            (Self::Notepad, Language::En) => "Notepad",
            (Self::VsCode, _) => "VS Code",
        }
    }
}

struct Registered {
    id: String,
    editor: RegisteredEditor,
}

/// 外部エディターのIDの対応表。Tauriのmanaged stateとして登録する。
#[derive(Default)]
pub struct ExternalEditors {
    /// 見つかった定番のエディター。起動時に1度だけ調べる。
    presets: Vec<(Preset, PathBuf)>,
    registered: Mutex<Vec<Registered>>,
    issued: AtomicU64,
    /// 設定の変更から対応表の更新までを、1件ずつ行うためのロック。追加（ダイアログの
    /// スレッド）と解除（メインスレッド）が重なると、古い一覧が後から反映されうる。
    updating: Mutex<()>,
}

impl ExternalEditors {
    /// 定番のエディターを探して作る。
    pub fn detect() -> Self {
        Self::with_presets(
            [
                (
                    Preset::Notepad,
                    first_launchable(windows_api::notepad().into_iter()),
                ),
                (
                    Preset::VsCode,
                    first_launchable(windows_api::app_paths("Code.exe")),
                ),
            ]
            .into_iter()
            .filter_map(|(preset, path)| Some((preset, path?)))
            .collect(),
        )
    }

    fn with_presets(presets: Vec<(Preset, PathBuf)>) -> Self {
        Self {
            presets,
            ..Self::default()
        }
    }

    /// 設定の一覧から対応表を作り直す。
    ///
    /// 残っているエディターのIDは引き継ぐ。振り直すと、別のエディターを追加した直後に、開いた
    /// ままのメニューから選んだ項目が効かなくなる。
    pub fn sync(&self, editors: &[RegisteredEditor]) {
        let mut registered = self.lock();
        let mut previous = std::mem::take(&mut *registered);
        *registered = editors
            .iter()
            // 手で編集された設定が上限を超えていても、メニューを埋めない。
            .take(MAX_EXTERNAL_EDITORS)
            .map(|editor| {
                let id = previous
                    .iter()
                    .position(|entry| entry.editor.path == editor.path)
                    .map(|index| previous.swap_remove(index).id)
                    .unwrap_or_else(|| {
                        format!("registered-{}", self.issued.fetch_add(1, Ordering::SeqCst))
                    });
                Registered {
                    id,
                    editor: editor.clone(),
                }
            })
            .collect();
    }

    /// Frontendへ渡す一覧。定番のエディター、登録したエディターの順に並べる。
    pub fn views(&self, language: Language) -> Vec<ExternalEditorView> {
        let mut views: Vec<ExternalEditorView> = Vec::new();
        let presets = self
            .presets
            .iter()
            .map(|(preset, _)| (preset.id().to_owned(), preset.name(language).to_owned()));
        let registered = self
            .lock()
            .iter()
            .map(|entry| (entry.id.clone(), display_name(&entry.editor)))
            .collect::<Vec<_>>();
        for (id, name) in presets.chain(registered) {
            let name = unique_name(name, &views);
            views.push(ExternalEditorView { id, name });
        }
        views
    }

    /// 登録したエディターだけの一覧。登録を解除するメニュー項目に使う。
    pub fn registered_views(&self, language: Language) -> Vec<ExternalEditorView> {
        self.views(language).split_off(self.presets.len())
    }

    fn resolve(&self, id: &str) -> Option<PathBuf> {
        self.presets
            .iter()
            .find(|(preset, _)| preset.id() == id)
            .map(|(_, path)| path.clone())
            .or_else(|| self.registered_path(id).map(PathBuf::from))
    }

    fn registered_path(&self, id: &str) -> Option<String> {
        self.lock()
            .iter()
            .find(|entry| entry.id == id)
            .map(|entry| entry.editor.path.clone())
    }

    fn start_update(&self) -> MutexGuard<'_, ()> {
        self.updating
            .lock()
            .expect("外部エディターの更新のロックに失敗")
    }

    fn lock(&self) -> MutexGuard<'_, Vec<Registered>> {
        // `panic = "abort"` の下では毒される経路が生じない（12章）。
        self.registered
            .lock()
            .expect("外部エディターのロックに失敗")
    }
}

/// 文書を外部エディターで開く。
///
/// 対象はパスのコピーと同じ検証を通す。起動はスコープのロックの外で行う。ネットワーク上の
/// 実行ファイルやウイルス対策ソフトの検査で待つ間、ほかの読込を止めないためである。
pub fn open(
    editors: &ExternalEditors,
    workspace: &WorkspaceHandle,
    request: &OpenInEditorRequest,
    launch: impl FnOnce(&Path, &str) -> io::Result<()>,
) -> Result<(), ErrorCode> {
    let program = editors
        .resolve(&request.editor_id)
        .filter(|path| is_launchable(path))
        .ok_or(ErrorCode::EditorNotFound)?;
    let document = workspace
        .with_copy_target(
            &request.scope_id,
            &request.path,
            CopyPathFormat::Absolute,
            |root| {
                let target = resolve_target(root, &request.path)?;
                if target.is_dir() {
                    return Err(ErrorCode::PathRejected);
                }
                Ok(display_path(&target))
            },
        )
        .ok_or(ErrorCode::WorkspaceNotFound)??;
    launch(&program, &document).map_err(|_| ErrorCode::EditorLaunchFailed)
}

/// エディターを起動する。引数は文書のパス1つだけで、シェルを介さない。
///
/// 作業フォルダーは実行ファイルのフォルダーにする。継承すると、md-peruseが起動された
/// フォルダーをエディターが掴み続ける。文書のフォルダーにすると、そこに置かれたDLLを
/// エディターが読み込みうる。
pub fn launch(program: &Path, document: &str) -> io::Result<()> {
    use std::process::{Command, Stdio};

    let mut command = Command::new(program);
    command
        .arg(document)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(folder) = program.parent() {
        command.current_dir(folder);
    }
    command.spawn().map(drop)
}

/// 起動してよい実行ファイルか。設定は手で編集できるため、登録時だけでなく起動の直前にも調べる。
///
/// `.exe` に限るのは、バッチファイルなどでは引数がコマンドとして解釈されうるためである。
fn is_launchable(path: &Path) -> bool {
    path.is_absolute()
        && path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
        && path.is_file()
}

/// 候補のうち、最初に起動できるもの。移動や削除で無効になった登録は飛ばす。
fn first_launchable(mut candidates: impl Iterator<Item = PathBuf>) -> Option<PathBuf> {
    candidates.find(|path| is_launchable(path))
}

/// 実行ファイルを選ぶダイアログを開き、選ばれたものを登録する。
pub fn pick_and_register<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let language = app.state::<AppState>().language();
    let filter = match language {
        Language::Ja => "プログラム",
        Language::En => "Programs",
    };
    let mut dialog = app.dialog().file().add_filter(filter, &["exe"]);
    if let Some(window) = app.get_webview_window(open_folder::MAIN_WINDOW) {
        dialog = dialog.set_parent(&window);
    }
    dialog.pick_file(move |picked| {
        let Some(path) = picked.and_then(|picked| picked.into_path().ok()) else {
            return;
        };
        if let Err(code) = register(&app, &path, windows_api::file_description(&path)) {
            open_folder::show_error(&app, &[code]);
        }
    });
}

fn register<R: Runtime>(
    app: &AppHandle<R>,
    path: &Path,
    description: Option<String>,
) -> Result<(), ErrorCode> {
    // 設定はJSONの文字列で持つ。Unicodeで表せないパスは、保存すると別のパスになる。
    let text = path
        .to_str()
        .filter(|_| is_launchable(path))
        .ok_or(ErrorCode::EditorUnsupported)?;
    let editor = RegisteredEditor {
        name: description.unwrap_or_default(),
        path: text.to_owned(),
    };
    update(app, on_main_thread(app), |store, _| {
        store.register_editor(editor);
        true
    });
    Ok(())
}

/// メニューで選ばれたエディターの登録を解除する。エディターそのものには触れない。
pub fn unregister<R: Runtime>(app: &AppHandle<R>, id: &str) {
    update(app, on_main_thread(app), |store, editors| {
        // 解除済みのIDなら何もしない。
        let Some(path) = editors.registered_path(id) else {
            return false;
        };
        store.unregister_editor(&path);
        true
    });
}

type Task = Box<dyn FnOnce() + Send>;

/// メインスレッドでは、その場で実行される。ほかのスレッドからは順番待ちになる。
fn on_main_thread<R: Runtime>(app: &AppHandle<R>) -> impl FnOnce(Task) {
    // 失敗するのはイベントループが終わった後（終了処理中）であり、伝える相手がいない。
    move |task| {
        let _ = app.run_on_main_thread(task);
    }
}

/// 登録を変え、対応表、メニュー、Frontendへ反映する。`change` は、変えたかどうかを返す。
fn update<R: Runtime>(
    app: &AppHandle<R>,
    schedule: impl FnOnce(Task),
    change: impl FnOnce(&SettingsStore, &ExternalEditors) -> bool,
) {
    let store = app.state::<SettingsStore>();
    let editors = app.state::<ExternalEditors>();
    {
        let _updating = editors.start_update();
        if !change(&store, &editors) {
            return;
        }
        editors.sync(&store.settings().external_editors);
    }
    // 一覧は渡さず、実行する時点の対応表を読ませる。ほかのスレッドからの依頼は、後から始まった
    // メインスレッドの変更に追い越されるため、ここで作った一覧は届く頃には古くなりうる。
    let app = app.clone();
    schedule(Box::new(move || {
        menu::refresh(&app);
        notify(&app);
    }));
}

/// 現在のUI言語の一覧をFrontendへ送る。メモ帳の表示名は言語で変わる。
///
/// メインスレッドから呼ぶこと。ほかのスレッドから送ると、WebViewへ届く順序が入れ替わりうる。
pub fn notify<R: Runtime>(app: &AppHandle<R>) {
    let editors = app
        .state::<ExternalEditors>()
        .views(app.state::<AppState>().language());
    // 送出の失敗は受け手（WebView）がいないときであり、伝える相手がいない。
    let _ = app.emit(
        EXTERNAL_EDITORS_CHANGED_EVENT,
        ExternalEditorsChangedEvent { editors },
    );
}

/// 実行ファイルの説明を1行に整える。説明がなければファイル名を使う。
fn display_name(editor: &RegisteredEditor) -> String {
    let name = editor
        .name
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let name = if name.is_empty() {
        Path::new(&editor.path)
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
            .unwrap_or_default()
    } else {
        name
    };
    if name.chars().count() <= MAX_NAME_CHARS {
        return name;
    }
    let short: String = name.chars().take(MAX_NAME_CHARS - 1).collect();
    format!("{}…", short.trim_end())
}

/// 同じ製品の複数の版など、名前が重なるものへ番号を付けて見分けられるようにする。
fn unique_name(name: String, used: &[ExternalEditorView]) -> String {
    let taken = |candidate: &str| used.iter().any(|view| view.name == candidate);
    if !taken(&name) {
        return name;
    }
    (2..)
        .map(|number| format!("{name} ({number})"))
        .find(|candidate| !taken(candidate))
        .expect("番号は尽きない")
}

mod windows_api {
    use std::ffi::{OsString, c_void};
    use std::os::windows::ffi::OsStringExt;
    use std::path::{Path, PathBuf};

    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW,
    };
    use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
    use windows::core::{HSTRING, PCWSTR};

    /// Windowsに付属するメモ帳。環境変数やPATHで別のものに差し替わらないよう、システム
    /// フォルダーから直接指す。
    pub fn notepad() -> Option<PathBuf> {
        let mut buffer = [0u16; 260];
        let length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
        // 0は失敗、バッファより大きい値は長さの不足を示す。
        let folder = buffer.get(..length).filter(|folder| !folder.is_empty())?;
        Some(PathBuf::from(OsString::from_wide(folder)).join("notepad.exe"))
    }

    /// インストーラーが `App Paths` へ登録した実行ファイル。利用者ごとの登録を先に返す。
    pub fn app_paths(executable: &str) -> impl Iterator<Item = PathBuf> {
        let key = HSTRING::from(format!(
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{executable}"
        ));
        [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
            .into_iter()
            .filter_map(move |root| {
                let mut buffer = [0u16; 1024];
                let mut bytes = size_of_val(&buffer) as u32;
                unsafe {
                    RegGetValueW(
                        root,
                        &key,
                        PCWSTR::null(),
                        RRF_RT_REG_SZ,
                        None,
                        Some(buffer.as_mut_ptr().cast::<c_void>()),
                        Some(&mut bytes),
                    )
                }
                .ok()
                .ok()?;
                let text = until_nul(&buffer);
                Some(PathBuf::from(text.trim_matches('"')))
            })
    }

    /// 実行ファイルのバージョン情報にある説明（エクスプローラーが示す名前）。
    pub fn file_description(path: &Path) -> Option<String> {
        let path = HSTRING::from(path.as_os_str());
        let block = unsafe {
            let size = GetFileVersionInfoSizeW(&path, None);
            if size == 0 {
                return None;
            }
            let mut block = vec![0u8; size as usize];
            GetFileVersionInfoW(&path, None, size, block.as_mut_ptr().cast()).ok()?;
            block
        };
        let translations = query(&block, r"\VarFileInfo\Translation", 1)?;
        translations.as_chunks::<2>().0.iter().find_map(|pair| {
            let key = format!(
                r"\StringFileInfo\{:04x}{:04x}\FileDescription",
                pair[0], pair[1]
            );
            Some(until_nul(&query(&block, &key, 2)?)).filter(|text| !text.trim().is_empty())
        })
    }

    /// バージョン情報の値を取り出す。`unit` は、APIが返す長さの1単位のバイト数である。
    /// 文字列は文字数（2バイト）、それ以外はバイト数で返る。
    fn query(block: &[u8], key: &str, unit: usize) -> Option<Vec<u16>> {
        let mut value = std::ptr::null_mut::<c_void>();
        let mut length = 0u32;
        let found = unsafe {
            VerQueryValueW(
                block.as_ptr().cast(),
                &HSTRING::from(key),
                &mut value,
                &mut length,
            )
        };
        if !found.as_bool() || value.is_null() {
            return None;
        }
        // 壊れた実行ファイルが示す長さを信じず、読む範囲をブロックの中に収める。
        let start = (value as usize).checked_sub(block.as_ptr() as usize)?;
        let end = start.checked_add(length as usize * unit)?.min(block.len());
        Some(
            block
                .get(start..end)?
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| u16::from_le_bytes(*pair))
                .collect(),
        )
    }

    fn until_nul(text: &[u16]) -> String {
        let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
        String::from_utf16_lossy(&text[..end])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::i18n::LanguagePreference;
    use crate::ipc::types::FileChangeEvent;
    use crate::path_guard::WorkspaceRoot;
    use crate::settings::Settings;
    use crate::watch_runtime::ChangeSink;
    use std::cell::RefCell;
    use std::fs;
    use std::sync::Arc;
    use tauri::Listener;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir()
                .join(format!("md-peruse-editor-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("一時フォルダーを作成できない");
            Self(path)
        }

        fn file(&self, name: &str) -> PathBuf {
            let path = self.0.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "x").unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    struct DiscardingSink;

    impl ChangeSink for DiscardingSink {
        fn file_change(&self, _event: FileChangeEvent) {}
        fn watcher_error(&self, _scope_id: &str, _code: ErrorCode) {}
        fn images_changed(&self, _scope_id: &str) {}
    }

    fn editor(name: &str, path: &Path) -> RegisteredEditor {
        RegisteredEditor {
            name: name.to_owned(),
            path: path.to_string_lossy().into_owned(),
        }
    }

    fn names(views: &[ExternalEditorView]) -> Vec<&str> {
        views.iter().map(|view| view.name.as_str()).collect()
    }

    #[test]
    fn presets_come_first_and_only_notepad_is_translated() {
        let editors = ExternalEditors::with_presets(vec![
            (Preset::Notepad, PathBuf::from(r"C:\notepad.exe")),
            (Preset::VsCode, PathBuf::from(r"C:\Code.exe")),
        ]);
        editors.sync(&[editor("Sakura", Path::new(r"C:\sakura.exe"))]);

        assert_eq!(
            names(&editors.views(Language::Ja)),
            ["メモ帳", "VS Code", "Sakura"]
        );
        assert_eq!(
            names(&editors.views(Language::En)),
            ["Notepad", "VS Code", "Sakura"]
        );
        assert_eq!(names(&editors.registered_views(Language::Ja)), ["Sakura"]);
    }

    #[test]
    fn display_names_fit_in_a_menu_item() {
        for (name, path, expected) in [
            ("Sakura Editor", r"C:\sakura.exe", "Sakura Editor"),
            ("  a\r\n\tb\0 ", r"C:\x.exe", "a b"),
            ("", r"C:\Program Files\My Editor.exe", "My Editor"),
            (" \0", r"C:\vim.exe", "vim"),
        ] {
            assert_eq!(display_name(&editor(name, Path::new(path))), expected);
        }
        let long = display_name(&editor(&"長".repeat(100), Path::new(r"C:\x.exe")));
        assert_eq!(long.chars().count(), MAX_NAME_CHARS);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn duplicate_names_are_numbered() {
        let editors =
            ExternalEditors::with_presets(vec![(Preset::VsCode, PathBuf::from(r"C:\Code.exe"))]);
        editors.sync(&[
            editor("VS Code", Path::new(r"C:\a.exe")),
            editor("VS Code", Path::new(r"C:\b.exe")),
        ]);
        assert_eq!(
            names(&editors.views(Language::Ja)),
            ["VS Code", "VS Code (2)", "VS Code (3)"]
        );
    }

    #[test]
    fn ids_follow_the_editor_and_are_never_reused() {
        let editors = ExternalEditors::default();
        editors.sync(&[editor("a", Path::new(r"C:\a.exe"))]);
        let old = editors.views(Language::Ja)[0].id.clone();
        assert_eq!(editors.resolve(&old), Some(PathBuf::from(r"C:\a.exe")));

        editors.sync(&[
            editor("b", Path::new(r"C:\b.exe")),
            editor("a", Path::new(r"C:\a.exe")),
        ]);
        assert_eq!(editors.resolve(&old), Some(PathBuf::from(r"C:\a.exe")));

        editors.sync(&[editor("b", Path::new(r"C:\b.exe"))]);
        assert_eq!(editors.resolve(&old), None);

        editors.sync(&[editor("a", Path::new(r"C:\a.exe"))]);
        assert_eq!(editors.resolve(&old), None);
        assert_eq!(editors.resolve("unknown"), None);
    }

    #[test]
    fn a_hand_edited_list_is_cut_at_the_limit() {
        let editors = ExternalEditors::default();
        let many: Vec<_> = (0..MAX_EXTERNAL_EDITORS + 3)
            .map(|n| editor(&n.to_string(), Path::new(r"C:\a.exe")))
            .collect();
        editors.sync(&many);
        assert_eq!(editors.views(Language::Ja).len(), MAX_EXTERNAL_EDITORS);
    }

    #[test]
    fn only_existing_absolute_exe_files_can_be_launched() {
        let temp = TempDir::new("launchable");
        for (name, expected) in [
            ("a.exe", true),
            ("b.EXE", true),
            ("c.bat", false),
            ("d.cmd", false),
            ("e.com", false),
            ("exe", false),
        ] {
            assert_eq!(is_launchable(&temp.file(name)), expected, "{name}");
        }
        assert!(!is_launchable(&temp.0.join("missing.exe")));
        assert!(!is_launchable(Path::new("notepad.exe")));
        fs::create_dir(temp.0.join("folder.exe")).unwrap();
        assert!(!is_launchable(&temp.0.join("folder.exe")));
    }

    #[test]
    fn stale_candidates_are_skipped() {
        let temp = TempDir::new("candidates");
        let (missing, valid) = (temp.0.join("old/Code.exe"), temp.file("new/Code.exe"));
        for (candidates, expected) in [
            (vec![missing.clone(), valid.clone()], Some(valid)),
            (vec![missing], None),
            (vec![], None),
        ] {
            assert_eq!(first_launchable(candidates.into_iter()), expected);
        }
    }

    /// 起動に渡るのは、解決した実行ファイルと、検証した文書の絶対パスだけである。
    #[test]
    fn only_validated_documents_reach_the_editor() {
        let temp = TempDir::new("open");
        let exe = temp.file("bin/editor.exe");
        temp.file("ws/資料 A/a & b.md");
        temp.file("ws/image.png");
        temp.file("secret.md");
        fs::create_dir(temp.0.join("ws/folder.md")).unwrap();
        let editors = ExternalEditors::default();
        editors.sync(&[
            editor("ok", &exe),
            editor("gone", &temp.0.join("bin/gone.exe")),
        ]);
        let views = editors.views(Language::Ja);
        let root = WorkspaceRoot::open(&temp.0.join("ws")).unwrap();
        let expected = display_path(&root.resolve("資料 A/a & b.md").unwrap());
        let state = AppState::new(LanguagePreference::Ja);
        state
            .open_workspace(&temp.0.join("ws"), Arc::new(DiscardingSink))
            .unwrap();
        let scope = state.scope_id().unwrap();

        let launched = RefCell::new(Vec::new());
        let run = |scope_id: &str, path: &str, editor_id: &str, result: io::Result<()>| {
            open(
                &editors,
                &state.workspace(),
                &OpenInEditorRequest {
                    scope_id: scope_id.to_owned(),
                    path: path.to_owned(),
                    editor_id: editor_id.to_owned(),
                },
                |program, document| {
                    launched
                        .borrow_mut()
                        .push((program.to_owned(), document.to_owned()));
                    result
                },
            )
        };
        let (ok, gone) = (views[0].id.as_str(), views[1].id.as_str());
        for (scope_id, path, id, code) in [
            (
                scope.as_str(),
                "資料 A/a & b.md",
                gone,
                ErrorCode::EditorNotFound,
            ),
            (
                &scope,
                "資料 A/a & b.md",
                "unknown",
                ErrorCode::EditorNotFound,
            ),
            (&scope, "missing.md", ok, ErrorCode::FileNotFound),
            (&scope, "image.png", ok, ErrorCode::PathRejected),
            (&scope, "folder.md", ok, ErrorCode::PathRejected),
            (&scope, "", ok, ErrorCode::PathRejected),
            (&scope, "../secret.md", ok, ErrorCode::PathRejected),
            ("other", "資料 A/a & b.md", ok, ErrorCode::WorkspaceNotFound),
        ] {
            assert_eq!(run(scope_id, path, id, Ok(())), Err(code), "{path} / {id}");
        }
        assert!(launched.borrow().is_empty());

        assert_eq!(run(&scope, "資料 A/a & b.md", ok, Ok(())), Ok(()));
        assert_eq!(*launched.borrow(), [(exe.clone(), expected)]);
        assert_eq!(
            run(
                &scope,
                "資料 A/a & b.md",
                ok,
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            ),
            Err(ErrorCode::EditorLaunchFailed)
        );
    }

    type Received = Arc<Mutex<Vec<Vec<ExternalEditorView>>>>;

    fn app_with_editors() -> (tauri::App<tauri::test::MockRuntime>, Received) {
        let app = tauri::test::mock_app();
        app.manage(AppState::new(LanguagePreference::Ja));
        app.manage(SettingsStore::without_saving(Settings::default()));
        app.manage(crate::recent::RecentFolders::new());
        app.manage(ExternalEditors::default());
        let received = Received::default();
        let seen = Arc::clone(&received);
        app.listen(EXTERNAL_EDITORS_CHANGED_EVENT, move |event| {
            let event: ExternalEditorsChangedEvent = serde_json::from_str(event.payload()).unwrap();
            seen.lock().unwrap().push(event.editors);
        });
        (app, received)
    }

    /// 追加と解除が重なっても、解除したエディターは一覧へ戻らない。
    ///
    /// 解除は、追加が対応表へ反映されるまで待つ。追加の通知はメインスレッドの順番待ちに入り、
    /// 解除の通知より後に届くが、その時点の一覧を運ぶ。
    #[test]
    fn a_late_notification_does_not_bring_back_an_unregistered_editor() {
        let temp = TempDir::new("concurrent");
        let (old, new) = (temp.file("old.exe"), temp.file("new.exe"));
        let (app, received) = app_with_editors();
        register(app.handle(), &old, None).unwrap();
        let old_id = received.lock().unwrap()[0][0].id.clone();

        let (done, finished) = std::sync::mpsc::channel();
        let mut unregistering = None;
        let mut queued = None;
        update(
            app.handle(),
            |task| queued = Some(task),
            |store, _| {
                store.register_editor(editor("", &new));
                let (handle, id) = (app.handle().clone(), old_id.clone());
                unregistering = Some(std::thread::spawn(move || {
                    unregister(&handle, &id);
                    done.send(()).unwrap();
                }));
                assert!(
                    finished
                        .recv_timeout(std::time::Duration::from_millis(200))
                        .is_err(),
                    "追加の反映中に、解除が割り込んだ"
                );
                true
            },
        );
        unregistering.unwrap().join().unwrap();
        assert_eq!(names(received.lock().unwrap().last().unwrap()), ["new"]);
        queued.unwrap()();

        let received = received.lock().unwrap();
        assert_eq!(received.len(), 3);
        assert_eq!(names(&received[2]), ["new"], "古い一覧が後から届いた");
        let editors = app.state::<ExternalEditors>();
        assert_eq!(editors.resolve(&old_id), None);
        // メニューの項目は、この一覧から組み直す。
        assert_eq!(names(&editors.registered_views(Language::Ja)), ["new"]);
        assert_eq!(
            app.state::<SettingsStore>().settings().external_editors,
            [editor("", &new)]
        );
    }

    #[test]
    fn registering_and_unregistering_notify_the_frontend() {
        let temp = TempDir::new("register");
        let exe = temp.file("editor.exe");
        let (app, received) = app_with_editors();

        assert_eq!(
            register(app.handle(), &temp.file("run.bat"), None),
            Err(ErrorCode::EditorUnsupported)
        );
        assert!(received.lock().unwrap().is_empty());

        register(app.handle(), &exe, Some("My Editor".to_owned())).unwrap();
        let id = {
            let received = received.lock().unwrap();
            assert_eq!(names(&received[0]), ["My Editor"]);
            received[0][0].id.clone()
        };

        unregister(app.handle(), "registered-unknown");
        assert_eq!(received.lock().unwrap().len(), 1, "未知のIDでは解除しない");

        unregister(app.handle(), &id);
        assert!(received.lock().unwrap()[1].is_empty());
        assert!(
            app.state::<SettingsStore>()
                .settings()
                .external_editors
                .is_empty()
        );
        assert!(exe.exists());
    }

    /// Windowsに必ずあるメモ帳で、場所と説明を実際のAPIから得られることを確かめる。
    #[test]
    fn windows_apis_find_notepad() {
        let notepad = windows_api::notepad().expect("システムフォルダーを取得できない");
        assert!(is_launchable(&notepad), "{notepad:?}");
        assert!(windows_api::file_description(&notepad).is_some_and(|name| !name.is_empty()));
        assert_eq!(
            windows_api::app_paths("md-peruse-not-registered.exe").count(),
            0
        );
        assert_eq!(
            windows_api::file_description(Path::new(r"C:\md-peruse-missing.exe")),
            None
        );
    }
}
