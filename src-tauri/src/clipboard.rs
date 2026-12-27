//! クリップボードへの書込み（design-decisions.md「パスコピーの境界と形式」「本文のコンテキストメニュー」）。
//!
//! 書き込む内容はRust側が決める。任意の文字列を書き込むcommandはFrontendへ公開しない。

use crate::ipc::error::ErrorCode;

/// プレーンテキストを書き込む。`owner` はメインウィンドウのハンドル。
///
/// `CF_UNICODETEXT` はNULで終わる形式であり、途中にNULがあると、貼り付け先にはそこまでしか
/// 渡らない。黙って欠けさせず、書き込む前に失敗させる。
pub fn write_text(owner: isize, text: &str) -> Result<(), ErrorCode> {
    if text.contains('\0') {
        return Err(ErrorCode::ClipboardTextUnsupported);
    }
    write_unicode_text(owner, text).map_err(|_| ErrorCode::ClipboardWriteFailed)
}

/// CF_UNICODETEXTの所有権はSetClipboardData成功時にOSへ移る。
fn write_unicode_text(owner: isize, text: &str) -> windows::core::Result<()> {
    use windows::Win32::Foundation::{
        ERROR_SUCCESS, GetLastError, GlobalFree, HANDLE, HGLOBAL, HWND,
    };
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};

    struct Allocation(HGLOBAL);
    impl Drop for Allocation {
        fn drop(&mut self) {
            // 所有権をOSへ渡せなかった場合の後始末。
            unsafe {
                let _ = GlobalFree(Some(self.0));
            }
        }
    }
    struct Clipboard;
    impl Drop for Clipboard {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }
    let encoded: Vec<u16> = text.encode_utf16().chain([0]).collect();
    unsafe {
        let memory = Allocation(GlobalAlloc(GMEM_MOVEABLE, encoded.len() * 2)?);
        let buffer = GlobalLock(memory.0).cast::<u16>();
        if buffer.is_null() {
            return Err(windows::core::Error::from_thread());
        }
        std::ptr::copy_nonoverlapping(encoded.as_ptr(), buffer, encoded.len());
        // 最後のロック解除は成功時も0を返すため、戻り値だけでは成否を判定できない。
        if GlobalUnlock(memory.0).is_err() && GetLastError() != ERROR_SUCCESS {
            return Err(windows::core::Error::from_thread());
        }
        OpenClipboard(Some(HWND(owner as *mut _)))?;
        let clipboard = Clipboard;
        EmptyClipboard()?;
        const CF_UNICODETEXT: u32 = 13;
        SetClipboardData(CF_UNICODETEXT, Some(HANDLE(memory.0.0)))?;
        std::mem::forget(memory);
        let result = CloseClipboard();
        std::mem::forget(clipboard);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 検査に落ちる入力だけを渡す。通る入力は、実行環境のクリップボードを書き換えてしまう。
    #[test]
    fn text_with_nul_is_rejected_before_touching_the_clipboard() {
        for text in ["\0", "前\0後", "末尾\0"] {
            assert_eq!(
                write_text(0, text),
                Err(ErrorCode::ClipboardTextUnsupported)
            );
        }
    }
}
