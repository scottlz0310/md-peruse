import { afterEach, describe, expect, test } from "bun:test";
import { copyText } from "./clipboard";

// DOMのテスト環境は `execCommand` を持たない。WebView2と同じく、`copy` イベントを
// 発火して結果を返す代役を置く。
const original = document.execCommand;
afterEach(() => {
  document.execCommand = original;
});

function stubExecCommand(result: boolean, dispatches: boolean) {
  const written: string[] = [];
  let prevented = false;
  document.execCommand = () => {
    if (dispatches) {
      const event = new Event("copy", { cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: {
          setData: (type: string, text: string) =>
            written.push(`${type}:${text}`),
        },
      });
      document.dispatchEvent(event);
      prevented = event.defaultPrevented;
    }
    return result;
  };
  return { written, prevented: () => prevented };
}

describe("copyText", () => {
  test("文字列だけを書き込み、選択範囲のコピーを止める", () => {
    const stub = stubExecCommand(true, true);
    expect(copyText("https://example.com/")).toBe(true);
    expect(stub.written).toEqual(["text/plain:https://example.com/"]);
    expect(stub.prevented()).toBe(true);
  });

  test.each([
    { result: false, dispatches: true },
    { result: true, dispatches: false },
  ])("書き込めなければ失敗を返す（%o）", ({ result, dispatches }) => {
    stubExecCommand(result, dispatches);
    expect(copyText("a")).toBe(false);
  });

  test("終わった後のコピーへ割り込まない", () => {
    const stub = stubExecCommand(true, true);
    copyText("a");
    document.execCommand("copy");
    expect(stub.written).toEqual(["text/plain:a"]);
    expect(stub.prevented()).toBe(false);
  });
});
