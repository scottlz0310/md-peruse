import { expect, test } from "bun:test";
import { MESSAGES } from "../i18n/messages";
import { editorItems } from "./editor-items";

test("エディターを受け取った順に並べ、先頭だけを区切り、選んだもののIDを渡す", () => {
  const opened: string[] = [];
  const items = editorItems(
    MESSAGES.ja.externalEditor,
    [
      { id: "notepad", name: "メモ帳" },
      { id: "registered-1-0", name: "Sakura" },
    ],
    (id) => opened.push(id),
  );

  expect(items.map(({ label, separated }) => [label, separated])).toEqual([
    ["メモ帳で開く", true],
    ["Sakuraで開く", false],
  ]);
  items[1]?.run();
  expect(opened).toEqual(["registered-1-0"]);
});

test("エディターがなければ、項目も区切りも出さない", () => {
  expect(editorItems(MESSAGES.en.externalEditor, [], () => {})).toEqual([]);
});
