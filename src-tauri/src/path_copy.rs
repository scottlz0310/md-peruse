use std::path::{Path, PathBuf};

use crate::ipc::error::ErrorCode;
use crate::ipc::types::{CopyPathFormat, CopyPathRequest};
use crate::path_guard::{PathRejection, ResolveError, WorkspaceRoot};
use crate::state::WorkspaceHandle;

/// 検証と書込みを同じスコープのロック内で行い、切替後の対象へコピーしない。
pub fn copy_path(
    workspace: &WorkspaceHandle,
    request: &CopyPathRequest,
    write: impl FnOnce(&str) -> Result<(), ErrorCode>,
) -> Result<(), ErrorCode> {
    workspace
        .with_copy_target(&request.scope_id, &request.path, request.format, |root| {
            let text = resolve_text(root, &request.path, request.format)?;
            write(&text)
        })
        .ok_or(ErrorCode::WorkspaceNotFound)?
}

/// ツリーとタブが示せる対象（フォルダーとMarkdownファイル）だけを、絶対パスへ解決する。
pub(crate) fn resolve_target(root: &WorkspaceRoot, path: &str) -> Result<PathBuf, ErrorCode> {
    let absolute = root.resolve(path).map_err(|error| match error {
        ResolveError::Rejected(PathRejection::Malformed) => ErrorCode::PathRejected,
        ResolveError::Rejected(PathRejection::Outside) => ErrorCode::PathOutsideWorkspace,
        ResolveError::Io(error) if error.kind() == std::io::ErrorKind::NotFound => {
            ErrorCode::FileNotFound
        }
        ResolveError::Io(_) => ErrorCode::FileAccessDenied,
    })?;
    if !absolute.is_dir() && !crate::file_kind::is_markdown_path(&absolute.to_string_lossy()) {
        return Err(ErrorCode::PathRejected);
    }
    Ok(absolute)
}

fn resolve_text(
    root: &WorkspaceRoot,
    path: &str,
    format: CopyPathFormat,
) -> Result<String, ErrorCode> {
    let absolute = resolve_target(root, path)?;
    match format {
        CopyPathFormat::Absolute => Ok(display_path(&absolute)),
        CopyPathFormat::Relative => Ok(if path.is_empty() {
            ".".to_owned()
        } else {
            path.to_owned()
        }),
    }
}

/// 他のアプリへ渡せる形にする。拡張長パス（`\\?\`）を受け付けないアプリがある。
pub(crate) fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pasteable_windows_paths() {
        for (input, expected) in [
            (
                r"\\?\C:\資料 フォルダー\文書.md",
                r"C:\資料 フォルダー\文書.md",
            ),
            (r"\\?\UNC\server\share\文書.md", r"\\server\share\文書.md"),
            (r"C:\a.md", r"C:\a.md"),
        ] {
            assert_eq!(display_path(Path::new(input)), expected);
        }
    }
}
