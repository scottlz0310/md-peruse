import type { Messages } from "../i18n/messages";
import type { LinkTarget } from "../markdown/link-target";
import { targetOfLink } from "../preview/link-click";
import type { ContextMenuItem } from "./ContextMenu";

type Actions = {
  copySelection: () => void;
  copyLink: (url: string) => void;
  copySource: () => void;
  print: () => void;
};

/**
 * 本文のコンテキストメニューの項目（design-decisions.md「本文のコンテキストメニュー」）。
 *
 * `null` は、WebView2の既定のメニューに任せることを示す。入力欄は貼り付けと切り取りを、画像は
 * 画像のコピーを、既定のメニューだけが提供する。
 */
export function documentMenuItems(
  target: EventTarget,
  documentPath: string,
  selection: Selection | null,
  messages: Messages["documentMenu"],
  actions: Actions,
  following: ContextMenuItem[] = [],
): ContextMenuItem[] | null {
  const element = target instanceof Element ? target : null;
  if (element?.closest("input, textarea, img")) return null;

  const items: ContextMenuItem[] = [];
  // 空白だけの選択もコピーできる。範囲があるかだけを見る。
  if (selection !== null && !selection.isCollapsed) {
    items.push({ label: messages.copy, run: actions.copySelection });
  }
  const link = element?.closest("a");
  const linked: LinkTarget | null = link
    ? targetOfLink(link, documentPath)
    : null;
  // 相対リンクとアンカーは、アプリの外で意味を持つURLにならない。
  if (linked?.kind === "external") {
    items.push({
      label: messages.copyLink,
      run: () => actions.copyLink(linked.url),
    });
  }
  items.push(
    { label: messages.copySource, run: actions.copySource },
    { label: messages.print, run: actions.print },
    ...following,
  );
  return items;
}
