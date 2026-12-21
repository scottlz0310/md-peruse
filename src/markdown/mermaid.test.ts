import { describe, expect, mock, test } from "bun:test";
import type { Element, Root } from "hast";
import { JSDOM } from "jsdom";
import { needsDecompressStub } from "../../test/jsdom-undici";
import { MERMAID_LIMITS } from "./limits";
import {
  createMermaidRenderer,
  createMermaidSanitizer,
  MermaidRenderError,
  mermaidConfig,
  selectMermaidDiagrams,
} from "./mermaid";

function pre(className: string[], text: string): Element {
  return {
    type: "element",
    tagName: "pre",
    properties: {},
    children: [
      {
        type: "element",
        tagName: "code",
        properties: { className },
        children: [{ type: "text", value: text }],
      },
    ],
  };
}

test("undiciの回避がまだ必要である（落ちたら回避を削除する）", () => {
  expect(needsDecompressStub).toBe(true);
});

// DOMPurifyが対応するDOM実装で検証する。happy-domでは `svg` 要素ごと除去される。
const jsdom = new JSDOM("<!DOCTYPE html>").window;
const sanitizeMermaidSvg = createMermaidSanitizer(
  jsdom as unknown as Parameters<typeof createMermaidSanitizer>[0],
);

function parse(svg: string): globalThis.Element {
  const host = jsdom.document.createElement("div");
  host.innerHTML = svg;
  const element = host.querySelector("svg");
  if (element === null) throw new Error("svgがない");
  return element as unknown as globalThis.Element;
}

describe("selectMermaidDiagrams", () => {
  test("mermaidのコードブロックだけを文書順に番号付きで選ぶ", () => {
    const first = pre(["language-mermaid"], "flowchart LR\n A-->B");
    const other = pre(["language-ts"], "let a;");
    const second = pre(["language-mermaid"], "pie");
    const tree: Root = { type: "root", children: [first, other, second] };

    const selected = selectMermaidDiagrams(tree);

    expect([...selected]).toEqual([
      [first, { source: "flowchart LR\n A-->B", index: 0 }],
      [second, { source: "pie", index: 1 }],
    ]);
  });
});

describe("selectMermaidDiagrams（数式）", () => {
  test("数式（math）の中は歩かず、その前後の図は選ぶ", () => {
    // 数式は1文書で10万を超える要素になりうる。子の中身（長さや要素）に触れたら例外になる配列を
    // 置き、歩かないことを確かめる。
    const math: Element = {
      type: "element",
      tagName: "math",
      properties: {},
      children: new Proxy([], {
        get() {
          throw new Error("mathの中を歩いた");
        },
      }),
    };
    const first = pre(["language-mermaid"], "pie");
    const second = pre(["language-mermaid"], "flowchart LR\n A-->B");

    const selected = selectMermaidDiagrams({
      type: "root",
      children: [first, math, second],
    });

    expect([...selected]).toEqual([
      [first, { source: "pie", index: 0 }],
      [second, { source: "flowchart LR\n A-->B", index: 1 }],
    ]);
  });
});

describe("mermaidConfig", () => {
  test("strictで、図の定義から安全側の設定を上書きさせない", () => {
    const config = mermaidConfig("dark");

    expect(config.securityLevel).toBe("strict");
    expect(config.maxEdges).toBe(MERMAID_LIMITS.maxEdges);
    expect(config.theme).toBe("dark");
    // 構文エラーの図をMermaidが文書の末尾へ描画しないようにする。
    expect(config.suppressErrorRendering).toBe(true);
    expect(config.secure).toEqual(
      expect.arrayContaining(["securityLevel", "maxEdges"]),
    );
  });
});

describe("sanitizeMermaidSvg", () => {
  test("style属性を表示属性へ移し、style属性そのものは残さない", () => {
    const svg = parse(
      sanitizeMermaidSvg(
        '<svg style="max-width: 450px;"><path style="stroke-width: 2; stroke-dasharray: 1, 0;"/><text style="text-anchor: middle; font-size: 16px;">a</text><rect style="fill:#ECECFF"/></svg>',
      ),
    );

    expect(svg.querySelector("[style]")).toBeNull();
    expect(svg.getAttribute("width")).toBe("450");
    const path = svg.querySelector("path");
    expect(path?.getAttribute("stroke-width")).toBe("2");
    expect(path?.getAttribute("stroke-dasharray")).toBe("1, 0");
    expect(svg.querySelector("text")?.getAttribute("text-anchor")).toBe(
      "middle",
    );
    expect(svg.querySelector("rect")?.getAttribute("fill")).toBe("#ECECFF");
  });

  // Mermaid 13.0.0が出力するSVGのルートの `style`（flowchart、実測）。要素は `var(--_mb)` のように参照する。
  const MERMAID_13_ROOT_STYLE =
    'max-width:370px;--_ff:var(--mermaid-fontFamily,Arimo, Arial, "Liberation Sans", Helvetica, sans-serif);--_mb:var(--mermaid-mainBkg,#f0f1fe);--_pb:var(--mermaid-primaryBorderColor,#6a6fdc);--_nt:var(--mermaid-nodeTextColor,color(from color(from var(--_mb) srgb-linear clamp(0,((0.2126*r + 0.7152*g + 0.0722*b) - 0.217316)*1e9,1) 0 0 / 1) srgb calc(1 + -0.878431*r) calc(1 + -0.866667*r) calc(1 + -0.74902*r)));--_ds:var(--mermaid-dropShadow,drop-shadow(4px 4px 0 rgb(0 0 0 / 0.06)))';

  function mermaid13Svg(style: string, id = "mermaid-diagram-1"): string {
    return `<svg id="${id}" viewBox="0 0 370 56" style="${style.replaceAll('"', "&quot;")}" font-family="var(--_ff)"><g class="nodes" fill="var(--_nt)"><g class="node"><rect width="152" height="40" fill="var(--_mb)" stroke="var(--_pb)" filter="var(--_ds)"/><text>Start</text></g></g></svg>`;
  }

  test("Mermaid 13のルートのCSSカスタムプロパティを、style要素へ移して参照を生かす", () => {
    const svg = parse(sanitizeMermaidSvg(mermaid13Svg(MERMAID_13_ROOT_STYLE)));

    expect(svg.querySelector("[style]")).toBeNull();
    expect(svg.getAttribute("width")).toBe("370");
    const styles = svg.querySelectorAll("style");
    expect(styles).toHaveLength(1);
    const css = styles[0]?.textContent ?? "";
    expect(css.startsWith("#mermaid-diagram-1{")).toBe(true);
    expect(css).toContain("--_mb:var(--mermaid-mainBkg,#f0f1fe)");
    expect(css).toContain(
      "--_nt:var(--mermaid-nodeTextColor,color(from color(from var(--_mb)",
    );
    expect(css).toContain(
      "--_ds:var(--mermaid-dropShadow,drop-shadow(4px 4px 0 rgb(0 0 0 / 0.06)))",
    );
    expect(css).toContain('"Liberation Sans"');
    // 参照する側の表示属性は、そのまま残る。
    expect(svg.querySelector("rect")?.getAttribute("fill")).toBe("var(--_mb)");
  });

  test.each([
    ["外部参照", "--_x:url(https://example.com/a.png)"],
    ["規則を閉じて続ける", "--_x:red}#a{background:blue"],
    ["コメント", "--_x:red/*"],
    ["エスケープ", "--_x:\\75rl(x)"],
    ["閉じない括弧", "--_x:var(--a"],
    ["閉じない引用符", '--_x:"abc'],
    ["タグ", "--_x:</style><script>"],
    ["名前が不正", "--:red"],
  ])("危険なCSSカスタムプロパティは移さない: %s", (_name, declaration) => {
    const svg = parse(
      sanitizeMermaidSvg(mermaid13Svg(`--_ok:#f0f1fe;${declaration}`)),
    );

    const css = svg.querySelector("style")?.textContent ?? "";
    expect(css).toContain("--_ok:#f0f1fe");
    expect(css).not.toContain("--_x");
    expect(css).not.toContain("background");
    expect(css).not.toContain("url(");
    expect(css).not.toContain("<");
  });

  test("カスタムプロパティの後ろに続く宣言は、CSSの規則へ流し込まれない", () => {
    const svg = parse(
      sanitizeMermaidSvg(
        mermaid13Svg("--_ok:#f0f1fe;background:blue;position:fixed"),
      ),
    );

    const css = svg.querySelector("style")?.textContent ?? "";
    expect(css).toBe("#mermaid-diagram-1{--_ok:#f0f1fe}");
  });

  test("ルートのsvg以外のCSSカスタムプロパティは移さない", () => {
    const svg = parse(
      sanitizeMermaidSvg(
        '<svg id="mermaid-diagram-1"><rect style="--_mb:#fff;fill:#ECECFF"/></svg>',
      ),
    );

    expect(svg.querySelector("style")).toBeNull();
    expect(svg.querySelector("rect")?.getAttribute("fill")).toBe("#ECECFF");
  });

  test.each(["", "1abc", "a b", 'a"b'])(
    "svgのIDがセレクタに使えない（%p）ときは、style要素を作らない",
    (id) => {
      const svg = parse(
        sanitizeMermaidSvg(
          `<svg id="${id.replaceAll('"', "&quot;")}" style="--_mb:#fff"></svg>`,
        ),
      );

      expect(svg.querySelector("style")).toBeNull();
      expect(svg.querySelector("[style]")).toBeNull();
    },
  );

  test.each(["hsl(80, 100%, 56.2745098039%)", "rgba(0, 0, 0, 0.5)"])(
    "色の関数表記 %s は表示属性へ移す",
    (color) => {
      const svg = parse(
        sanitizeMermaidSvg(`<svg><rect style="fill: ${color}"/></svg>`),
      );

      expect(svg.querySelector("rect")?.getAttribute("fill")).toBe(color);
    },
  );

  test.each([
    ["外部参照", "fill: url(http://example.com/x)"],
    ["表示属性でないプロパティ", "background: red"],
    ["色でない関数表記", "fill: var(--x)"],
    ["関数表記に続く値", "fill: rgb(1,2,3) url(#x)"],
  ])("%sは移さない", (_, style) => {
    const svg = parse(
      sanitizeMermaidSvg(`<svg><rect style="${style}"/></svg>`),
    );
    const rect = svg.querySelector("rect");

    expect(rect?.getAttributeNames()).toEqual([]);
  });

  test("スクリプト、foreignObject、イベント属性、リンク先を落とす", () => {
    const svg = parse(
      sanitizeMermaidSvg(
        '<svg onload="alert(1)"><script>alert(1)</script><foreignObject><img src="x" onerror="alert(1)"></foreignObject><a href="javascript:alert(1)"><rect/></a><style>#id{fill:red}</style></svg>',
      ),
    );

    expect(svg.hasAttribute("onload")).toBe(false);
    expect(svg.querySelector("script, foreignObject, img")).toBeNull();
    expect(svg.querySelector("a")?.hasAttribute("href")).toBe(false);
    // テーマの `style` 要素は残す。CSPの `style-src-elem` が許可する（5.5）。
    expect(svg.querySelector("style")).not.toBeNull();
  });
});

type Render = (id: string, source: string) => Promise<{ svg: string }>;

/** 描画の失敗を待ち、`MermaidRenderError` が持つ失敗の種類を返す。 */
async function failureOf(rendering: Promise<unknown>) {
  const error = await rendering.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(MermaidRenderError);
  return (error as MermaidRenderError).failure;
}

function rendererWith(render: Render, overrides: { timeoutMs?: number } = {}) {
  const api = { initialize: mock(() => {}), render: mock(render) };
  const renderMermaid = createMermaidRenderer({
    load: async () => api as never,
    timeoutMs: overrides.timeoutMs ?? 1_000,
    concurrency: 2,
    // 描画結果がsanitizeを通ることだけを確かめる。sanitizeの中身は上のテストで固定する。
    sanitize: (svg) => svg.replace("<script>x</script>", ""),
  });
  return { api, renderMermaid };
}

describe("createMermaidRenderer", () => {
  test("図ごとに一意なIDで描画し、sanitizeしたSVGを返す", async () => {
    const { api, renderMermaid } = rendererWith(async (id) => ({
      svg: `<svg id="${id}"><script>x</script></svg>`,
    }));

    const [a, b] = await Promise.all([
      renderMermaid("flowchart LR\n A-->B", "default"),
      renderMermaid("pie", "dark"),
    ]);

    const ids = api.render.mock.calls.map(([id]) => id);
    expect(new Set(ids).size).toBe(2);
    expect(a).not.toContain("script");
    expect(b).toContain(`id="${ids[1]}"`);
    expect(api.initialize).toHaveBeenLastCalledWith(mermaidConfig("dark"));
  });

  test("同時に描画する図の数を上限に抑え、終わった順に次を始める", async () => {
    const pending: (() => void)[] = [];
    const { api, renderMermaid } = rendererWith(
      (id) =>
        new Promise((resolve) => {
          pending.push(() => resolve({ svg: `<svg id="${id}"></svg>` }));
        }),
    );

    const results = [1, 2, 3].map((n) => renderMermaid(`pie ${n}`, "default"));
    await Bun.sleep(0);
    expect(api.render).toHaveBeenCalledTimes(MERMAID_LIMITS.concurrentRenders);

    pending[0]?.();
    await Bun.sleep(0);
    expect(api.render).toHaveBeenCalledTimes(3);

    for (const resolve of pending) resolve();
    expect(await Promise.all(results)).toHaveLength(3);
  });

  test("時間内に終わらない描画は理由を示して打ち切る", async () => {
    const { renderMermaid } = rendererWith(() => new Promise(() => {}), {
      timeoutMs: 10,
    });

    expect(await failureOf(renderMermaid("pie", "default"))).toEqual({
      kind: "timeout",
    });
  });

  test("構文エラーは理由を示す", async () => {
    const { renderMermaid } = rendererWith(async () => {
      throw new Error("Parse error on line 2");
    });

    expect(
      await failureOf(renderMermaid("flowchart LR\n A -->", "default")),
    ).toEqual({ kind: "renderFailed", detail: "Parse error on line 2" });
  });

  test("入力サイズの上限を超えた図は読み込みも描画もしない", async () => {
    const load = mock(async () => {
      throw new Error("呼ばれない");
    });
    const renderMermaid = createMermaidRenderer({
      load,
      timeoutMs: 1_000,
      concurrency: 2,
      sanitize: (svg) => svg,
    });

    expect(
      await failureOf(
        renderMermaid(
          "x".repeat(MERMAID_LIMITS.perDiagramBytes + 1),
          "default",
        ),
      ),
    ).toEqual({ kind: "tooLarge" });
    expect(load).not.toHaveBeenCalled();
  });

  test("Mermaidを読み込めなければ理由を示し、次の描画で読み込み直す", async () => {
    let attempts = 0;
    const renderMermaid = createMermaidRenderer({
      load: async () => {
        attempts += 1;
        throw new Error("chunk load failed");
      },
      timeoutMs: 1_000,
      concurrency: 2,
      sanitize: (svg) => svg,
    });

    const failure = {
      kind: "loadFailed",
      detail: "chunk load failed",
    } as const;
    expect(await failureOf(renderMermaid("pie", "default"))).toEqual(failure);
    expect(await failureOf(renderMermaid("pie", "default"))).toEqual(failure);
    expect(attempts).toBe(2);
  });
});
