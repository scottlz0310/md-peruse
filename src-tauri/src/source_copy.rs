//! Markdownのソースのコピー（design-decisions.md「本文のコンテキストメニュー」）。

use crate::ipc::error::ErrorCode;
use crate::path_guard::WorkspaceRoot;
use crate::read::{ReadError, read_source};

/// コピーの失敗。読込と書込みで、利用者へ示す原因と補足が異なる。
#[derive(Debug)]
pub enum CopySourceError {
    Read(ReadError),
    Write(ErrorCode),
}

/// ファイルを読み直し、改行を変えずに `write` へ渡す。読めなければ `write` を呼ばない。
pub fn copy_source(
    root: &WorkspaceRoot,
    relative: &str,
    write: impl FnOnce(&str) -> Result<(), ErrorCode>,
) -> Result<(), CopySourceError> {
    let source = read_source(root, relative).map_err(CopySourceError::Read)?;
    write(&source.text).map_err(CopySourceError::Write)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path_guard::{PathRejection, ResolveError};
    use std::fs;
    use std::path::PathBuf;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir()
                .join(format!("md-peruse-source-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("一時フォルダーを作成できない");
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn source_is_copied_without_changing_newlines() {
        let temp = TempDir::new("newlines");
        let root = WorkspaceRoot::open(&temp.0).unwrap();
        let utf16: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain("# 見出し\r\n".encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        for (name, bytes, expected) in [
            ("lf.md", "# a\n\n- b\n".as_bytes().to_vec(), "# a\n\n- b\n"),
            ("crlf.md", b"# a\r\n\r\n".to_vec(), "# a\r\n\r\n"),
            ("mixed.md", b"a\r\nb\nc\rd".to_vec(), "a\r\nb\nc\rd"),
            // BOMは文字コードの印であり、本文ではない。
            ("bom.md", "\u{FEFF}# 見出し".as_bytes().to_vec(), "# 見出し"),
            ("utf16.md", utf16, "# 見出し\r\n"),
            ("empty.md", Vec::new(), ""),
        ] {
            fs::write(temp.0.join(name), bytes).unwrap();
            let mut written = None;
            copy_source(&root, name, |text| {
                written = Some(text.to_owned());
                Ok(())
            })
            .unwrap();
            assert_eq!(written.as_deref(), Some(expected), "{name}");
        }
    }

    #[test]
    fn unreadable_targets_do_not_touch_the_clipboard() {
        let temp = TempDir::new("unreadable");
        let root = WorkspaceRoot::open(&temp.0).unwrap();
        fs::write(temp.0.join("broken.md"), [0xFF, 0x41]).unwrap();
        let copy = |path: &str| copy_source(&root, path, |_| panic!("書き込んだ: {path}"));

        assert!(matches!(
            copy("broken.md"),
            Err(CopySourceError::Read(ReadError::Decode))
        ));
        assert!(matches!(
            copy("missing.md"),
            Err(CopySourceError::Read(ReadError::Resolve(ResolveError::Io(
                _
            ))))
        ));
        assert!(matches!(
            copy("../secret.md"),
            Err(CopySourceError::Read(ReadError::Resolve(
                ResolveError::Rejected(PathRejection::Malformed)
            )))
        ));
    }

    #[test]
    fn writer_errors_are_preserved() {
        let temp = TempDir::new("writer");
        let root = WorkspaceRoot::open(&temp.0).unwrap();
        fs::write(temp.0.join("a.md"), "# a").unwrap();

        assert!(matches!(
            copy_source(&root, "a.md", |_| Err(ErrorCode::ClipboardWriteFailed)),
            Err(CopySourceError::Write(ErrorCode::ClipboardWriteFailed))
        ));
    }
}
