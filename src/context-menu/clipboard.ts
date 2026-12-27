/**
 * 選択範囲とリンクのコピー。どちらも `copy` イベントを通し、Frontendへクリップボードの権限を
 * 与えずに、利用者の操作の中だけで書き込む。
 *
 * `navigator.clipboard` は使わない。WebView2が権限の確認を出し、選択範囲の書式も
 * 自分で組み立てることになる。`execCommand("copy")` は `Ctrl+C` と同じ内容を書く。
 */

/** 選択範囲を `Ctrl+C` と同じ形式で書き込む。書き込めなければ `false`。 */
export function copySelection(): boolean {
  return document.execCommand("copy");
}

/** 文字列をプレーンテキストとして書き込む。選択範囲は変えない。書き込めなければ `false`。 */
export function copyText(text: string): boolean {
  let written = false;
  function onCopy(event: ClipboardEvent) {
    if (event.clipboardData === null) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    written = true;
  }
  document.addEventListener("copy", onCopy);
  try {
    return document.execCommand("copy") && written;
  } finally {
    document.removeEventListener("copy", onCopy);
  }
}
