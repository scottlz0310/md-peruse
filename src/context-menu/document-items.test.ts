import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { MESSAGES } from "../i18n/messages";
import { documentMenuItems } from "./document-items";

const messages = MESSAGES.ja.documentMenu;
const { copy, copyLink, copySource, print } = messages;

let article: HTMLElement;
beforeEach(() => {
  article = document.createElement("article");
  article.innerHTML = `
    <p id="text">本文</p>
    <a id="external" href="https://example.com/a?b=1&amp;c=2"><code id="nested">外部</code></a>
    <a id="relative" href="other.md">相対</a>
    <a id="anchor" href="#見出し">アンカー</a>
    <a id="dropped">hrefなし</a>
    <img id="image" alt="画像" />
    <input id="input" />`;
  document.body.append(article);
});
afterEach(() => {
  window.getSelection()?.removeAllRanges();
  article.remove();
});

function element(id: string): Element {
  const found = article.querySelector(`#${id}`);
  if (found === null) throw new Error(`要素がない: ${id}`);
  return found;
}

function open(id: string, calls: string[] = []) {
  return documentMenuItems(
    element(id),
    "docs/a.md",
    window.getSelection(),
    messages,
    {
      copySelection: () => calls.push("selection"),
      copyLink: (url) => calls.push(url),
      copySource: () => calls.push("source"),
      print: () => calls.push("print"),
    },
  );
}

describe("本文のコンテキストメニューの項目", () => {
  test.each([
    ["text", [copySource, print]],
    ["external", [copyLink, copySource, print]],
    ["nested", [copyLink, copySource, print]],
    ["relative", [copySource, print]],
    ["anchor", [copySource, print]],
    ["dropped", [copySource, print]],
  ])("%s の上で開く", (id, labels) => {
    expect(open(id)?.map((item) => item.label)).toEqual(labels);
  });

  test.each(["image", "input"])("%s は既定のメニューに任せる", (id) => {
    expect(open(id)).toBeNull();
  });

  test("選択範囲があるときだけコピーを出す", () => {
    window.getSelection()?.selectAllChildren(element("text"));
    expect(open("text")?.map((item) => item.label)).toEqual([
      copy,
      copySource,
      print,
    ]);
    window.getSelection()?.collapseToStart();
    expect(open("text")?.map((item) => item.label)).toEqual([
      copySource,
      print,
    ]);
  });

  test("項目は対応する操作を呼び、リンクは書かれたままのURLを渡す", () => {
    window.getSelection()?.selectAllChildren(element("text"));
    const calls: string[] = [];
    for (const item of open("external", calls) ?? []) item.run();
    expect(calls).toEqual([
      "selection",
      "https://example.com/a?b=1&c=2",
      "source",
      "print",
    ]);
  });
});
