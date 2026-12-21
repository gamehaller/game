// Game pages thin shell: builds this site from an official, signed game-ui release.
//
//   node build.mjs          (Vercel and Cloudflare run it for you; no npm install needed)
//
// 1. Picks the version: GAME_UI_VERSION = "stable" (default: the newest stable release) or X.Y.Z (pin
//    or roll back). "stable" reads stable.json from the official pages and checks its signature.
// 2. Downloads that release's manifest.json and manifest.json.sig, checks the signature with the
//    official keys below and that the manifest is that version.
// 3. Stops when the release needs a newer shell (minShell) or was revoked (stable.json's revoked).
// 4. Downloads the package, checks its sha256 against the manifest, unpacks dist/ (the site) and
//    deploy/ (copied to worker/: the Cloudflare entry and the config check).
// 5. Writes dist/version.json (shown by the operator pages' 游戏页 tab) and dist/_headers, and, when
//    GAME_CONFIG (or the GAME_* variables) is set at build time, dist/config.json (Vercel). On
//    Cloudflare the worker serves /config.json from the GAME_CONFIG secret at run time.
// Any failed check stops the build: the platform keeps serving the previous deployment.
//
// Only Node's built-in modules and the system tar. Settings (environment variables):
//   GAME_UI_VERSION   stable (default) or X.Y.Z
//   GAME_CONFIG       the one-line config.json from the operator pages' 游戏页设定 (or GAME_* variables)
//   GAME_UI_ALLOW_REVOKED=1   build a pinned version even though it was revoked (not recommended)
import { createHash, createPublicKey, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Version of this shell; a release whose manifest asks for more (minShell) refuses to build here.
const SHELL_VERSION = 1;
// Official ed25519 public keys (base64 SPKI): primary, then backup. A release or stable.json signed
// by either one is accepted.
const OFFICIAL_KEYS = [
  "MCowBQYDK2VwAyEAwrqwM7yc2ACl+Usb7lLs+xteMmvFp453gN/t1c/+IZE=",
  "MCowBQYDK2VwAyEAIaZeNlAANgeQWhXRKewGKiQcQPOYy70plWiE09HqMB8=",
];
const RELEASES = "https://github.com/gamehaller/game/releases/download";
const CHANNEL = "https://gamehaller.github.io/game/game-ui";
// Tests point these at a local server (the signatures are still checked with OFFICIAL_KEYS).
const releases = process.env.GAME_UI_RELEASES_URL || RELEASES;
const channel = process.env.GAME_UI_CHANNEL_URL || CHANNEL;

const ROOT = process.cwd();
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const cmp = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };

function fail(msg) {
  console.error(`\n[game-ui] 建置停止：${msg}\n[game-ui] Build stopped. The platform keeps serving the previous deployment.\n`);
  process.exit(1);
}
const log = (msg) => console.log(`[game-ui] ${msg}`);

const keys = OFFICIAL_KEYS.map((k, i) => {
  try {
    const key = createPublicKey({ key: Buffer.from(k, "base64"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ed25519") throw new Error("not ed25519");
    return key;
  } catch { return fail(`尚未设定官方公钥（OFFICIAL_KEYS[${i}] 不是 ed25519 公钥）`); }
});
// The signature files hold one line: base64 of the 64-byte ed25519 signature of the file's bytes.
function signedBy(data, sigText) {
  const sig = Buffer.from(String(sigText).trim(), "base64");
  return sig.length === 64 && keys.some((k) => verify(null, data, k, sig));
}

// Body of url, or null on 404 when optional; anything else that goes wrong stops the build.
async function get(url, what, optional = false) {
  let r;
  try { r = await fetch(url, { redirect: "follow", headers: { "cache-control": "no-cache" } }); }
  catch (e) { return fail(`下载${what}失败（${url}）：${e.cause?.code || e.message}`); }
  if (optional && r.status === 404) return null;
  if (!r.ok) return fail(`下载${what}失败：HTTP ${r.status}（${url}）`);
  return Buffer.from(await r.arrayBuffer());
}

// ---- 1. version -------------------------------------------------------------------------------
const want = (process.env.GAME_UI_VERSION || "stable").trim();
if (want !== "stable" && !SEMVER.test(want)) fail(`GAME_UI_VERSION 要是 stable 或 X.Y.Z（目前是「${want}」）`);
let stable = null;
// stable.json is needed for "stable", and checked for revoked versions when pinned too.
const stableBytes = await get(`${channel}/stable.json`, "稳定版资讯", true);
if (!stableBytes && want !== "stable") log(`读不到 stable.json：无法检查 v${want} 是否被撤回，照锁定的版本建置`);
if (stableBytes) {
  const sig = await get(`${channel}/stable.json.sig`, "稳定版资讯的签章");
  if (!signedBy(stableBytes, sig)) fail("stable.json 的签章不符：不是官方发布的，停止建置");
  stable = JSON.parse(stableBytes.toString("utf8"));
  if (!SEMVER.test(stable?.version || "")) fail("stable.json 内容不正确");
}
const version = want === "stable" ? stable?.version : want;
if (!version) fail("官方还没有发布稳定版");
const revoked = Array.isArray(stable?.revoked) ? stable.revoked : [];
if (revoked.includes(version)) {
  if (want === "stable") fail(`稳定版 v${version} 已被撤回`);
  if (process.env.GAME_UI_ALLOW_REVOKED !== "1") {
    fail(`v${version} 已被官方撤回，请把 GAME_UI_VERSION 改成 stable（目前是 v${stable.version}）或其他版本`);
  }
  log(`注意：v${version} 已被官方撤回，因为 GAME_UI_ALLOW_REVOKED=1 仍然建置`);
}

// ---- 2. manifest ------------------------------------------------------------------------------
const base = `${releases}/game-ui-v${version}`;
const manifestBytes = await get(`${base}/manifest.json`, "发布资讯（manifest）");
const manifestSig = await get(`${base}/manifest.json.sig`, "发布资讯的签章");
if (!signedBy(manifestBytes, manifestSig)) fail(`v${version} 的 manifest 签章不符：不是官方发布的版本，停止建置`);
const manifest = JSON.parse(manifestBytes.toString("utf8"));
if (manifest.name !== "game-ui" || manifest.version !== version) fail(`manifest 是 ${manifest.name} v${manifest.version}，不是要求的 game-ui v${version}`);
if (!/^[0-9a-f]{64}$/.test(manifest.sha256 || "") || !/^game-ui-[0-9.]+\.tar\.gz$/.test(manifest.tarball || "")) fail("manifest 内容不正确");

// ---- 3. shell version -------------------------------------------------------------------------
if (Number(manifest.minShell || 0) > SHELL_VERSION) {
  fail(`v${version} 需要新版的建置脚本（薄壳 ${manifest.minShell}，这里是 ${SHELL_VERSION}）。请到运营后台「游戏页」照说明更新 build.mjs`);
}

// ---- 4. package -------------------------------------------------------------------------------
const tgz = await get(`${base}/${manifest.tarball}`, "游戏页发布包");
const sha = createHash("sha256").update(tgz).digest("hex");
if (sha !== manifest.sha256) fail(`发布包的 sha256 不符（${sha}）`);
const tmp = mkdtempSync(join(tmpdir(), "game-ui-"));
let config = null;
process.on("exit", () => rmSync(tmp, { recursive: true, force: true })); // fail() exits from inside the try
try {
  writeFileSync(join(tmp, "p.tgz"), tgz);
  // Only directories and regular files: a link could point outside the package.
  const listing = execFileSync("tar", ["-tvzf", join(tmp, "p.tgz")], { encoding: "utf8" });
  for (const line of listing.split("\n").filter(Boolean)) {
    if (!/^[-d]/.test(line)) fail(`发布包里有不是一般档案的项目：${line}`);
  }
  const names = execFileSync("tar", ["-tzf", join(tmp, "p.tgz")], { encoding: "utf8" }).split("\n").filter(Boolean);
  for (const n of names) if (n.startsWith("/") || n.split("/").includes("..")) fail(`发布包里有不安全的路径：${n}`);
  mkdirSync(join(tmp, "x"));
  execFileSync("tar", ["-xzf", join(tmp, "p.tgz"), "-C", join(tmp, "x"), "--no-same-owner", "--no-same-permissions"]);
  for (const d of ["dist", "deploy"]) if (!existsSync(join(tmp, "x", d))) fail(`发布包里没有 ${d}/`);
  // The package's own config check, before anything here is replaced.
  const configCheck = join(tmp, "x", "deploy", "game-config.mjs");
  if (existsSync(configCheck)) {
    const { buildGameConfig } = await import(pathToFileURL(resolve(configCheck)).href);
    try { config = buildGameConfig(process.env); } catch (e) { fail(e.message); }
  }
  // ---- 5. replace dist/ and worker/; version.json, headers, config.json ------------------------
  for (const d of ["dist", "worker"]) rmSync(join(ROOT, d), { recursive: true, force: true });
  cpSync(join(tmp, "x", "dist"), join(ROOT, "dist"), { recursive: true });
  cpSync(join(tmp, "x", "deploy"), join(ROOT, "worker"), { recursive: true });
} finally { rmSync(tmp, { recursive: true, force: true }); }
rmSync(join(ROOT, "dist", "config.json"), { force: true });
writeFileSync(join(ROOT, "dist", "version.json"), JSON.stringify({
  gameUi: version, sha256: sha, channel: want === "stable" ? "stable" : "pinned", pinned: want !== "stable", shell: SHELL_VERSION,
  contracts: manifest.contracts || {}, builtAt: new Date().toISOString(),
}) + "\n");
// Cloudflare static assets read _headers (Vercel uses vercel.json); /config.json comes from the worker there.
writeFileSync(join(ROOT, "dist", "_headers"),
  "/version.json\n  Access-Control-Allow-Origin: *\n  Cache-Control: no-store\n/config.json\n  Access-Control-Allow-Origin: *\n  Cache-Control: no-store\n");
if (config) writeFileSync(join(ROOT, "dist", "config.json"), JSON.stringify(config, null, 2) + "\n");
const files = readdirSync(join(ROOT, "dist"), { recursive: true }).length;
log(`v${version}（${want === "stable" ? "最新稳定版" : "锁定的版本"}）签章与 sha256 正确，${files} 个档案；config.json ${config ? "已写入" : "未设定（Cloudflare 由 worker 在执行时提供）"}`);
