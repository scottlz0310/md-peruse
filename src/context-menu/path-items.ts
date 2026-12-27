import type { Messages } from "../i18n/messages";
import type { CopyPathFormat } from "../types/generated/CopyPathFormat";
import type { ContextMenuItem } from "./ContextMenu";

/**
 * ツリーとタブのメニュー。パスのコピーに、対象に応じた項目を続ける。
 *
 * loose tabには、相対パスの基準になるワークスペースがない。
 */
export function pathMenu(
  messages: Messages["pathCopy"],
  relative: boolean,
  copy: (format: CopyPathFormat) => Promise<void>,
  following: ContextMenuItem[] = [],
): { label: string; items: ContextMenuItem[] } {
  const formats: CopyPathFormat[] = relative
    ? ["absolute", "relative"]
    : ["absolute"];
  return {
    label: messages.menu,
    items: [
      ...formats.map((format) => ({
        label: messages[format],
        run: () => void copy(format),
      })),
      ...following,
    ],
  };
}
