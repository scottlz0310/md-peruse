import type { Messages } from "../i18n/messages";
import type { ExternalEditorView } from "../types/generated/ExternalEditorView";
import type { ContextMenuItem } from "./ContextMenu";

/** 外部エディターで開く項目（design-decisions.md「外部エディターで開く」）。 */
export function editorItems(
  messages: Messages["externalEditor"],
  editors: readonly ExternalEditorView[],
  open: (editorId: string) => void,
): ContextMenuItem[] {
  return editors.map(({ id, name }, index) => ({
    label: messages.openWith(name),
    separated: index === 0,
    run: () => open(id),
  }));
}
