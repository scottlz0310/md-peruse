import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export type ContextMenuItem = {
  label: string;
  /** 前の項目との間に区切り線を置く。 */
  separated?: boolean;
  /** メニューを閉じ、フォーカスを戻した後に呼ぶ。 */
  run: () => void;
};

export type ContextMenuTarget = {
  label: string;
  items: ContextMenuItem[];
  /** 閉じたときにフォーカスを戻す要素。 */
  returnFocus: HTMLElement;
  x: number;
  y: number;
};

type OpenOptions = {
  /** メニューの読み上げ名。 */
  label: string;
  items: ContextMenuItem[];
  /** 省略すると、イベントを受けた要素へ戻す。その要素がフォーカスを持てないときに指定する。 */
  returnFocus?: HTMLElement;
};

/**
 * ツリー、タブ、本文が共有するコンテキストメニュー。
 *
 * 項目は開いた時点のものを保持する。開いている間に表示中の文書が替わっても、別の対象を
 * 操作しないためである。
 */
export function useContextMenu() {
  const [target, setTarget] = useState<ContextMenuTarget | null>(null);
  const close = useCallback(() => setTarget(null), []);
  function open(
    event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>,
    { label, items, returnFocus = event.currentTarget }: OpenOptions,
  ) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setTarget({
      label,
      items,
      returnFocus,
      x: "clientX" in event ? event.clientX : rect.left,
      y: "clientY" in event ? event.clientY : rect.bottom,
    });
  }
  return {
    open,
    /** 右クリックやキーを受けた要素とは別の位置に開く。 */
    openAt: (next: ContextMenuTarget) => setTarget(next),
    menu:
      target &&
      createPortal(
        <ContextMenu target={target} onClose={close} />,
        document.body,
      ),
  };
}

export function isContextMenuKey(event: {
  key: string;
  shiftKey: boolean;
}): boolean {
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}

function ContextMenu({
  target,
  onClose,
}: {
  target: ContextMenuTarget;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const id = `context-menu-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
  const [position, setPosition] = useState({ x: target.x, y: target.y });
  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    setPosition({
      x: Math.max(0, Math.min(target.x, window.innerWidth - rect.width)),
      y: Math.max(0, Math.min(target.y, window.innerHeight - rect.height)),
    });
    element.querySelector<HTMLButtonElement>("button")?.focus();
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !element.contains(event.target))
        onClose();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [target, onClose]);

  function close() {
    onClose();
    if (target.returnFocus.isConnected) target.returnFocus.focus();
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    const buttons = Array.from(menu.current?.querySelectorAll("button") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    switch (event.key) {
      case "Escape":
      case "Tab":
        event.preventDefault();
        close();
        return;
      case "ArrowDown":
        buttons[(index + 1) % buttons.length]?.focus();
        break;
      case "ArrowUp":
        buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
        break;
      case "Home":
        buttons[0]?.focus();
        break;
      case "End":
        buttons.at(-1)?.focus();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
  return (
    <>
      <style>{`#${id} { left: ${position.x}px; top: ${position.y}px; }`}</style>
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={target.label}
        className="context-menu"
        onKeyDown={keyDown}
        // メニューの上での右クリックに、WebView2の既定のメニューを重ねない。
        onContextMenu={(event) => event.preventDefault()}
      >
        {target.items.map((item) => (
          <Fragment key={item.label}>
            {item.separated && <hr />}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                item.run();
              }}
            >
              {item.label}
            </button>
          </Fragment>
        ))}
      </div>
    </>
  );
}
