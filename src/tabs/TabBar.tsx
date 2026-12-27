import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { isContextMenuKey, useContextMenu } from "../context-menu/ContextMenu";
import { editorItems } from "../context-menu/editor-items";
import { pathMenu } from "../context-menu/path-items";
import { useMessages } from "../i18n/LanguageContext";
import { useResizeObserver } from "../layout/use-resize-observer";
import { type TabSet, tabTitle } from "../state/tab-set";
import type { CopyPathFormat } from "../types/generated/CopyPathFormat";
import type { ExternalEditorView } from "../types/generated/ExternalEditorView";

type Props = {
  set: TabSet;
  onCopyPath: (
    scopeId: string,
    path: string,
    format: CopyPathFormat,
  ) => Promise<void>;
  editors: readonly ExternalEditorView[];
  onOpenInEditor: (scopeId: string, path: string, editorId: string) => void;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  /** プレビュータブを固定する（タブのダブルクリック）。 */
  onPin: (tabId: string) => void;
};

/** タブの要素のID。プレビュー領域の `aria-labelledby` から参照する。 */
export function tabElementId(tabId: string): string {
  return `document-tab-${tabId}`;
}

/**
 * タブバー（design-decisions.md 9.1、10章）。
 *
 * WAI-ARIAのtabsパターンに従う。`←` / `→` でフォーカスを移しながらアクティブにし
 * （自動アクティブ化）、`Home` / `End` で端へ移る。プレビュータブは斜体で示す。
 * 中クリックと閉じるボタンでタブを閉じる。幅に収まらないタブは横にスクロールし、
 * アクティブなタブは、変わったときと幅が変わったときに、見える位置へ動かす。
 */
export function TabBar({
  set,
  onActivate,
  onClose,
  onPin,
  onCopyPath,
  editors,
  onOpenInEditor,
}: Props) {
  const messages = useMessages();
  const contextMenu = useContextMenu();
  const list = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLDivElement>());

  // 矢印キーは `focus()` で動くが、ツリーからの新規オープン、`Ctrl+Tab`、タブを閉じた後の
  // 切り替えは動かさないため、画面外のタブがアクティブになる。ウィンドウを狭めたときも、
  // 右端にあったアクティブなタブが隠れる。アニメーションはしない。
  const reveal = useCallback(() => {
    if (set.activeTabId === null) return;
    elements.current
      .get(set.activeTabId)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [set.activeTabId]);
  useEffect(reveal, [reveal]);
  useResizeObserver(list, reveal);

  function move(tabId: string | undefined) {
    if (tabId === undefined) return;
    onActivate(tabId);
    elements.current.get(tabId)?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>, index: number) {
    const { tabs } = set;
    switch (event.key) {
      case "ArrowRight":
        move(tabs[(index + 1) % tabs.length]?.tabId);
        break;
      case "ArrowLeft":
        move(tabs[(index - 1 + tabs.length) % tabs.length]?.tabId);
        break;
      case "Home":
        move(tabs[0]?.tabId);
        break;
      case "End":
        move(tabs[tabs.length - 1]?.tabId);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <>
      <div
        ref={list}
        role="tablist"
        aria-label={messages.tabListLabel}
        className="tab-bar"
      >
        {set.tabs.map((tab, index) => {
          const active = tab.tabId === set.activeTabId;
          const openMenu = (
            event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>,
          ) =>
            contextMenu.open(
              event,
              pathMenu(
                messages.pathCopy,
                tab.rootLabel === null,
                (format) => onCopyPath(tab.scopeId, tab.path, format),
                editorItems(messages.externalEditor, editors, (editorId) =>
                  onOpenInEditor(tab.scopeId, tab.path, editorId),
                ),
              ),
            );
          return (
            <div
              key={tab.tabId}
              ref={(element) => {
                if (element) elements.current.set(tab.tabId, element);
                else elements.current.delete(tab.tabId);
              }}
              id={tabElementId(tab.tabId)}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              className={tab.preview ? "tab tab-preview" : "tab"}
              title={tab.path}
              onClick={() => onActivate(tab.tabId)}
              onDoubleClick={() => onPin(tab.tabId)}
              onAuxClick={(event) => {
                if (event.button !== 1) return;
                event.preventDefault();
                onClose(tab.tabId);
              }}
              onContextMenu={openMenu}
              onKeyDown={(event) => {
                if (isContextMenuKey(event)) openMenu(event);
                else onKeyDown(event, index);
              }}
            >
              <span className="tab-title">{tabTitle(tab)}</span>
              {tab.status === "deleted" && (
                <span className="tab-deleted">{messages.tabDeleted}</span>
              )}
              <button
                type="button"
                className="tab-close"
                aria-label={messages.closeTab(tabTitle(tab))}
                tabIndex={-1}
                onClick={(event) => {
                  // タブのクリック（アクティブ化）へ伝えない。
                  event.stopPropagation();
                  onClose(tab.tabId);
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      {contextMenu.menu}
    </>
  );
}
