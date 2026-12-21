// Bun組み込みの `undici` には、jsdom 31.1.0以降が呼ぶ `interceptors.decompress` がない（oven-sh/bun#50422）。
// jsdomを使うテストは通信しないので素通しで足りる。Bun側が対応すると、mermaid.test.ts の検知テストが落ちる。
// そのときは、このファイルと、これを読み込む行、検知テストを消す。
// 先に読み込んだファイルがスタブを当てても検知が狂わないよう、判定はここで1回だけ行う。
const { interceptors } = require("undici") as {
  interceptors: Record<string, unknown>;
};

export const needsDecompressStub = interceptors.decompress === undefined;
interceptors.decompress ??= () => (dispatch: unknown) => dispatch;
