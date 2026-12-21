import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import "../../test/jsdom-undici";
import type { MermaidTheme } from "./mermaid";
import { createMermaidSanitizer, mermaidConfig } from "./mermaid";

/**
 * 実際のMermaidを通して、サニタイズ後のSVGが参照するCSS変数がすべて定義されていることを確かめる。
 *
 * Mermaid 13は配色を、ルートの `style` 属性のカスタムプロパティ（`--_mb` など）と、各要素の
 * `fill="var(--_mb)"` で表す。定義が落ちると、ノードと文字が黒、線が `none` になる。
 * 色の値はブラウザでの描画でしか確かめられない（実測は design-decisions.md 8.4）ため、
 * ここではレイアウトに依存しない「参照と定義の一致」を検査する。
 */
const jsdom = new JSDOM("<!doctype html><body></body>", {
  pretendToBeVisual: true,
});
const svgProto = (
  jsdom.window as unknown as { SVGElement: { prototype: object } }
).SVGElement.prototype as Record<string, unknown>;
// jsdomは描画しないため、文字の寸法をMermaidへ固定で返す。値はレイアウトにだけ影響する。
svgProto.getBBox = () => ({ x: 0, y: 0, width: 50, height: 20 });
svgProto.getComputedTextLength = () => 50;

const sanitize = createMermaidSanitizer(
  jsdom.window as unknown as Parameters<typeof createMermaidSanitizer>[0],
);

type Mermaid = typeof import("mermaid").default;
let mermaid: Mermaid;
const saved = {
  window: (globalThis as Record<string, unknown>).window,
  document: (globalThis as Record<string, unknown>).document,
};

beforeAll(async () => {
  Object.assign(globalThis, {
    window: jsdom.window,
    document: jsdom.window.document,
  });
  mermaid = (await import("mermaid")).default;
});

afterAll(() => {
  Object.assign(globalThis, saved);
});

const DIAGRAMS: [string, string][] = [
  ["フローチャート", "flowchart LR\n A[Start] --> B[Finish]"],
  ["円グラフ", 'pie title Pets\n "Dogs" : 386\n "Cats" : 85'],
  ["シーケンス図", "sequenceDiagram\n A->>B: Hi\n B-->>A: Yo"],
];
const THEMES: MermaidTheme[] = ["default", "dark", "neutral"];

describe("Mermaid 13の出力のサニタイズ", () => {
  test.each(
    DIAGRAMS.flatMap(([name, source]) =>
      THEMES.map((theme) => [name, source, theme] as const),
    ),
  )(
    "%s（%s）は、参照するCSS変数がすべて定義される",
    async (_name, source, theme) => {
      mermaid.initialize(mermaidConfig(theme));
      const { svg } = await mermaid.render("mermaid-diagram-1", source);

      const clean = sanitize(svg);

      const host = jsdom.window.document.createElement("div");
      host.innerHTML = clean;
      expect(host.querySelector("[style]")).toBeNull();
      const styles = host.querySelectorAll("style");
      expect(styles).toHaveLength(1);
      const css = styles[0]?.textContent ?? "";
      const defined = new Set(css.match(/--_[a-zA-Z0-9_-]+(?=:)/g));
      expect(defined.size).toBeGreaterThan(0);

      const referenced = new Set<string>();
      for (const element of host.querySelectorAll("*")) {
        if (element.tagName.toLowerCase() === "style") continue;
        for (const attribute of element.attributes) {
          for (const match of attribute.value.matchAll(
            /var\((--_[a-zA-Z0-9_-]+)/g,
          )) {
            if (match[1] !== undefined) referenced.add(match[1]);
          }
        }
      }
      expect(referenced.size).toBeGreaterThan(0);
      expect([...referenced].filter((name) => !defined.has(name))).toEqual([]);
    },
  );
});
