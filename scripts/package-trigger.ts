#!/usr/bin/env bun
// Pull Request の差分から、Package（MSIX の生成、WACK、シンボルの検査）を動かすかを判定する。
// CI（ci.yml の「MSIX 検証の要否」）が使う。理由は design-decisions.md 4.4。
//
// 使い方: bun run scripts/package-trigger.ts <変更前のコミット> <変更後のコミット>

import { appendFileSync } from "node:fs";

/** 変更があれば、必ず Package を動かすファイル。末尾が `/` のものは、その下のすべて。 */
const PACKAGE_PATHS = [
  ".github/workflows/package.yml",
  "mise.toml",
  "packaging/",
  "scripts/build-msix.ps1",
  "scripts/check-symbols.ps1",
  "scripts/generate-wide-logo.ps1",
  "scripts/pack-msixupload.ps1",
];

export interface ManifestSources {
  packageJson: string;
  cargoToml: string;
}

function winappVersion(packageJson: string): string {
  const version =
    JSON.parse(packageJson).devDependencies?.["@microsoft/winappcli"];
  if (typeof version !== "string") {
    throw new Error(
      "package.json の devDependencies に @microsoft/winappcli がありません",
    );
  }
  return version;
}

function releaseProfile(cargoToml: string): unknown {
  const manifest = Bun.TOML.parse(cargoToml) as {
    profile?: { release?: unknown };
  };
  return manifest.profile?.release;
}

/** Package を動かす理由を返す。空なら動かさない。 */
export function findPackageReasons(
  changedPaths: readonly string[],
  before: ManifestSources,
  after: ManifestSources,
): string[] {
  const reasons = changedPaths.filter((path) =>
    PACKAGE_PATHS.some((target) =>
      target.endsWith("/") ? path.startsWith(target) : path === target,
    ),
  );
  // 依存の更新で頻繁に変わるファイルは、MSIX の生成に関わる値だけを比べる。
  if (winappVersion(before.packageJson) !== winappVersion(after.packageJson)) {
    reasons.push("package.json の @microsoft/winappcli");
  }
  if (
    !Bun.deepEquals(
      releaseProfile(before.cargoToml),
      releaseProfile(after.cargoToml),
    )
  ) {
    reasons.push("src-tauri/Cargo.toml の [profile.release]");
  }
  return reasons;
}

function git(...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args]);
  if (!result.success) {
    throw new Error(
      `git ${args.join(" ")} が失敗しました: ${result.stderr.toString()}`,
    );
  }
  return result.stdout.toString();
}

if (import.meta.main) {
  const [before, after] = process.argv.slice(2);
  if (!before || !after) {
    throw new Error("変更前と変更後のコミットを指定してください");
  }
  const sources = (commit: string): ManifestSources => ({
    packageJson: git("show", `${commit}:package.json`),
    cargoToml: git("show", `${commit}:src-tauri/Cargo.toml`),
  });
  // --no-renames: 対象のフォルダーから外へ移したファイルも、元のパスで拾う。
  const changedPaths = git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    before,
    after,
  )
    .split("\0")
    .filter(Boolean);

  const reasons = findPackageReasons(
    changedPaths,
    sources(before),
    sources(after),
  );
  console.log(
    reasons.length > 0
      ? `Package を動かします: ${reasons.join("、")}`
      : "Package は不要です",
  );
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `package=${reasons.length > 0}\n`,
    );
  }
}
