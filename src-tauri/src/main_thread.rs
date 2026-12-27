//! メインスレッドへの処理の依頼。

use tauri::{AppHandle, Runtime};

pub(crate) type Task = Box<dyn FnOnce() + Send>;

/// メインスレッドでは、その場で実行される。ほかのスレッドからは順番待ちになる。
pub(crate) fn on_main_thread<R: Runtime>(app: &AppHandle<R>) -> impl FnOnce(Task) {
    // 失敗するのはイベントループが終わった後（終了処理中）であり、伝える相手がいない。
    move |task| {
        let _ = app.run_on_main_thread(task);
    }
}
