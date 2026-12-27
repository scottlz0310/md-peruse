import { useEffect } from "react";
import { useMessages } from "../i18n/LanguageContext";

/** 成功の通知を消すまでの時間。失敗は理由を読む必要があるため、閉じるまで残す。 */
export const COPIED_NOTICE_MS = 5000;

/** コピーの結果。表示のたびに新しいオブジェクトを渡すと、消えるまでの時間を数え直す。 */
export type CopyResult = { readonly text: string; readonly failed: boolean };

/**
 * コピーの結果の通知。
 *
 * 本文の流れへ入れず、ウィンドウの下端に重ねる。本文の途中で操作しても見え、読んでいる位置が
 * ずれないようにするためである。
 */
export function CopyNotice({
  result,
  onClose,
}: {
  result: CopyResult;
  onClose: () => void;
}) {
  const messages = useMessages();
  useEffect(() => {
    if (result.failed) return;
    const timer = setTimeout(onClose, COPIED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [result, onClose]);
  return (
    <div className="copy-notice">
      <p role={result.failed ? "alert" : "status"}>{result.text}</p>
      <button
        type="button"
        aria-label={messages.closeCopyNotice}
        onClick={onClose}
      >
        ×
      </button>
    </div>
  );
}
