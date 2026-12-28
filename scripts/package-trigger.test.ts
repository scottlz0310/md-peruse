import { describe, expect, test } from "bun:test";
import { findPackageReasons, type ManifestSources } from "./package-trigger";

const CARGO = `[dependencies]
serde = "1.0.0"

[profile.release]
debug = "line-tables-only"
strip = true
`;

const base: ManifestSources = {
  packageJson: JSON.stringify({
    dependencies: { react: "19.0.0" },
    devDependencies: { "@microsoft/winappcli": "0.9.0" },
  }),
  cargoToml: CARGO,
  tauriConf: JSON.stringify({
    version: "0.4.0",
    build: { beforeBuildCommand: "bun run build" },
  }),
};

describe("変更したファイル", () => {
  test.each([
    ".github/workflows/package.yml",
    "assets/wide-logo.png",
    "mise.toml",
    "packaging/Package.appxmanifest.template",
    "scripts/build-msix.ps1",
    "scripts/check-symbols.ps1",
    "scripts/generate-wide-logo.ps1",
    "scripts/pack-msixupload.ps1",
    "src-tauri/icons/StoreLogo.png",
  ])("%s は Package を動かす", (path) => {
    expect(findPackageReasons(["README.md", path], base, base)).toEqual([path]);
  });

  test.each([
    ".github/workflows/ci.yml",
    "docs/packaging/guide.md",
    "package.json",
    "scripts/capture-screen.ps1",
    "src-tauri/Cargo.toml",
    "src-tauri/tauri.conf.json",
    "src/mise.toml",
  ])("%s だけでは動かさない", (path) => {
    expect(findPackageReasons([path], base, base)).toEqual([]);
  });
});

describe("[profile.release]", () => {
  test.each([
    ["値の変更", CARGO.replace("line-tables-only", "none")],
    ["項目の追加", `${CARGO}lto = true\n`],
    ["項目の削除", CARGO.replace("strip = true\n", "")],
    ["節の削除", CARGO.slice(0, CARGO.indexOf("[profile.release]"))],
    [
      "下の節の追加",
      `${CARGO}\n[profile.release.package.serde]\nopt-level = 3\n`,
    ],
  ])("%s は Package を動かす", (_, cargoToml) => {
    expect(
      findPackageReasons(["src-tauri/Cargo.toml"], base, {
        ...base,
        cargoToml,
      }),
    ).toEqual(["src-tauri/Cargo.toml の [profile.release]"]);
  });

  test.each([
    ["依存の更新", CARGO.replace("1.0.0", "1.0.1")],
    ["コメントの追加", CARGO.replace("strip", "# 説明\nstrip")],
    ["別の profile の追加", `${CARGO}\n[profile.dev]\ndebug = true\n`],
  ])("%s では動かさない", (_, cargoToml) => {
    expect(
      findPackageReasons(["src-tauri/Cargo.toml"], base, {
        ...base,
        cargoToml,
      }),
    ).toEqual([]);
  });
});

describe("tauri.conf.json の beforeBuildCommand", () => {
  test("コマンドの変更は Package を動かす", () => {
    const tauriConf = base.tauriConf.replace("bun run build", "bun run x");
    expect(
      findPackageReasons(["src-tauri/tauri.conf.json"], base, {
        ...base,
        tauriConf,
      }),
    ).toEqual(["src-tauri/tauri.conf.json の beforeBuildCommand"]);
  });

  test("アプリの版の変更では動かさない", () => {
    const tauriConf = base.tauriConf.replace("0.4.0", "0.5.0");
    expect(
      findPackageReasons(["src-tauri/tauri.conf.json"], base, {
        ...base,
        tauriConf,
      }),
    ).toEqual([]);
  });
});

describe("winapp CLI の版", () => {
  test("版の変更は Package を動かす", () => {
    const packageJson = base.packageJson.replace("0.9.0", "0.9.1");
    expect(
      findPackageReasons(["package.json"], base, { ...base, packageJson }),
    ).toEqual(["package.json の @microsoft/winappcli"]);
  });

  test("ほかの依存の更新では動かさない", () => {
    const packageJson = base.packageJson.replace("19.0.0", "19.0.1");
    expect(
      findPackageReasons(["package.json"], base, { ...base, packageJson }),
    ).toEqual([]);
  });

  test("版を読めなければ、不要とみなさずに失敗する", () => {
    expect(() =>
      findPackageReasons([], base, { ...base, packageJson: "{}" }),
    ).toThrow("@microsoft/winappcli");
  });
});
