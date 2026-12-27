import { useEffect } from "react";
import { useMessages } from "../i18n/LanguageContext";

/** 成功の通知を消すまでの時間。失敗は理由を読む必要があるため、閉じるまで残す。 */
export const DONE_NOTICE_MS = 5000;

/** 操作の結果。表示のたびに新しいオブジェクトを渡すと、消えるまでの時間を数え直す。 */
export type ActionResult = { readonly text: string; readonly failed: boolean };

/**
 * コンテキストメニューの操作の結果の通知。
 *
 * 本文の流れへ入れず、ウィンドウの下端に重ねる。本文の途中で操作しても見え、読んでいる位置が
 * ずれないようにするためである。
 */
export function ActionNotice({
  result,
  onClose,
}: {
  result: ActionResult;
  onClose: () => void;
}) {
  const messages = useMessages();
  useEffect(() => {
    if (result.failed) return;
    const timer = setTimeout(onClose, DONE_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [result, onClose]);
  return (
    <div className="action-notice">
      <p role={result.failed ? "alert" : "status"}>{result.text}</p>
      <button
        type="button"
        aria-label={messages.closeActionNotice}
        onClick={onClose}
      >
        ×
      </button>
    </div>
  );
}
