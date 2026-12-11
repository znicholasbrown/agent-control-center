// Tests for the shared fetch cache (dashboard/server/git-cache.ts).
// Run: tests/git-cache.test.sh
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  attachClone, cacheAttached, cacheKey, cachePath, ensureCache, fetchCache, lastCacheFetch, updateFromCache,
} from "../dashboard/server/git-cache.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = path.join(ROOT, ".tmp", `git-cache.${process.pid}`);
const REMOTE = path.join(TMP, "remote.git");
const URL = `file://${REMOTE}`;
const CENTER = path.join(TMP, "center");
const A = path.join(TMP, "a");
const B = path.join(TMP, "b");

const sh = (args: string[], cwd = TMP): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let n = 0;
function push(): string {
  const seed = path.join(TMP, "seed");
  fs.writeFileSync(path.join(seed, `f${++n}`), `content ${n}\n`.repeat(1000));
  sh(["add", "."], seed);
  sh(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", `c${n}`], seed);
  sh(["push", "-q", "origin", "main"], seed);
  return sh(["rev-parse", "HEAD"], seed);
}
const countFiles = (dir: string): number => {
  let c = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) c += e.isDirectory() ? countFiles(path.join(dir, e.name)) : 1;
  return c;
};

before(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(CENTER, { recursive: true });
  sh(["init", "-q", "--bare", "-b", "main", REMOTE]);
  sh(["-C", REMOTE, "config", "uploadpack.allowFilter", "true"]);
  sh(["-C", REMOTE, "config", "uploadpack.allowAnySHA1InWant", "true"]);
  sh(["init", "-q", "-b", "main", "seed"]);
  sh(["-C", "seed", "remote", "add", "origin", REMOTE]);
  for (let i = 0; i < 3; i++) push();
  for (const d of [A, B]) sh(["clone", "-q", "--filter=blob:none", URL, d]);
});
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test("cacheKey normalizes GitHub remotes", () => {
  for (const r of ["git@github.com:PrefectHQ/nebula-ui.git", "https://github.com/PrefectHQ/nebula-ui",
    "https://github.com/PrefectHQ/nebula-ui.git"]) {
    assert.equal(cacheKey(r), "github.com/PrefectHQ/nebula-ui");
  }
  assert.match(cacheKey("file:///x/remote.git"), /^other\/[0-9a-f]{16}$/);
  assert.equal(cachePath("/c", "git@github.com:a/b.git"), "/c/git-cache/github.com/a/b.git");
});

test("ensureCache creates one bare cache", async () => {
  const [ok1, p1] = await ensureCache(CENTER, URL);
  const [ok2, p2] = await ensureCache(CENTER, URL);
  assert.ok(ok1 && ok2, p1);
  assert.equal(p1, p2);
  assert.equal(p1, cachePath(CENTER, URL));
  assert.equal(sh(["-C", p1, "config", "gc.pruneExpire"]), "never");
  assert.equal(sh(["-C", p1, "config", "maintenance.auto"]), "false");
  assert.equal(sh(["-C", p1, "rev-parse", "--is-bare-repository"]), "true");
});

test("lastCacheFetch follows FETCH_HEAD", async () => {
  const cache = cachePath(CENTER, URL);
  fs.rmSync(path.join(cache, "FETCH_HEAD"), { force: true });
  assert.equal(lastCacheFetch(cache), null);
  const [ok, out] = await fetchCache(cache);
  assert.ok(ok, out);
  const t = lastCacheFetch(cache);
  assert.ok(t !== null && Math.abs(t - Date.now() / 1000) < 5, String(t));
});

test("updateFromCache copies no objects", async () => {
  const cache = cachePath(CENTER, URL);
  assert.equal(attachClone(A, cache), true);
  const head = push();
  const [ok, out] = await fetchCache(cache);
  assert.ok(ok, out);
  const before = countFiles(path.join(A, ".git", "objects"));
  const [ok2, out2] = await updateFromCache(A, cache);
  assert.ok(ok2, out2);
  assert.equal(countFiles(path.join(A, ".git", "objects")), before);
  assert.equal(sh(["-C", A, "rev-parse", "origin/main"]), head);
});

test("two clones, one cache fetch", async () => {
  const cache = cachePath(CENTER, URL);
  attachClone(A, cache);
  attachClone(B, cache);
  const head = push();
  assert.ok((await fetchCache(cache))[0]);
  for (const d of [A, B]) {
    const [ok, out] = await updateFromCache(d, cache);
    assert.ok(ok, out);
    assert.equal(sh(["-C", d, "rev-parse", "origin/main"]), head);
  }
});

test("attachClone keeps other lines", () => {
  const cache = cachePath(CENTER, URL);
  const alt = path.join(B, ".git", "objects", "info", "alternates");
  fs.writeFileSync(alt, "/some/other/objects\n");
  attachClone(B, cache);
  assert.equal(attachClone(B, cache), false);
  const lines = fs.readFileSync(alt, "utf8").split("\n").filter(Boolean);
  assert.deepEqual(lines, ["/some/other/objects", path.join(cache, "objects")]);
  fs.writeFileSync(alt, path.join(cache, "objects") + "\n"); // later tests need a working B
});

test("cacheAttached reports a missing cache", () => {
  const cache = cachePath(CENTER, URL);
  assert.equal(cacheAttached(A, cache), "ok");
  fs.renameSync(cache, cache + ".moved");
  try {
    assert.equal(cacheAttached(A, cache), "missing");
  } finally {
    fs.renameSync(cache + ".moved", cache);
  }
  assert.equal(cacheAttached(A, cache), "ok");
  const C = path.join(TMP, "c");
  sh(["clone", "-q", "--filter=blob:none", URL, C]);
  assert.equal(cacheAttached(C, cache), "detached");
});

// ---- the network pass: one cache fetch per remote ---------------------------
const PROJECTS = ["p1", "p2", "p3"];
const mainOf = (center: string, p: string) => path.join(center, "projects", p, "code", "repo", "main");

async function centerWithThreeClones(name: string): Promise<{ center: string; Center: any }> {
  const center = path.join(TMP, name);
  for (const p of PROJECTS) {
    const dir = path.join(center, "projects", p);
    fs.mkdirSync(path.join(dir, "code", "repo"), { recursive: true });
    fs.writeFileSync(path.join(dir, "PROJECT.md"),
      `---\nname: ${p}\nstatus: active\nrepos:\n  - name: repo\n    remote: ${URL}\n    default_branch: main\n---\n\n# ${p}\n`);
    sh(["clone", "-q", "--filter=blob:none", URL, mainOf(center, p)]);
  }
  const { Center } = await import("../dashboard/server/scan.ts");
  return { center, Center };
}
const fetchErrors = (c: any): string[] => c.net.errors.filter((e: string) => e.startsWith("fetch "));

test("one cache for three clones", async () => {
  const { center, Center } = await centerWithThreeClones("net1");
  const head = push();
  const c = new Center(center);
  await c.networkRefresh();
  assert.deepEqual(fetchErrors(c), []);
  const caches = fs.readdirSync(path.join(center, "git-cache", "other")).filter((d) => d.endsWith(".git"));
  assert.equal(caches.length, 1);
  for (const p of PROJECTS) {
    assert.equal(sh(["-C", mainOf(center, p), "rev-parse", "origin/main"]), head);
    assert.equal(cacheAttached(mainOf(center, p), cachePath(center, URL)), "ok");
  }
});

test("recent cache is not fetched again, and maxAge 0 fetches", async () => {
  const { center, Center } = await centerWithThreeClones("net2");
  const c = new Center(center);
  await c.networkRefresh();
  const old = sh(["-C", mainOf(center, "p1"), "rev-parse", "origin/main"]);
  const stamp = lastCacheFetch(cachePath(center, URL));
  const head = push();
  await c.networkRefresh();
  assert.equal(lastCacheFetch(cachePath(center, URL)), stamp);
  for (const p of PROJECTS) assert.equal(sh(["-C", mainOf(center, p), "rev-parse", "origin/main"]), old);
  await c.networkRefresh(null, 6, 0);
  for (const p of PROJECTS) assert.equal(sh(["-C", mainOf(center, p), "rev-parse", "origin/main"]), head);
});

test("failed cache fetch gives one error", async () => {
  const { center, Center } = await centerWithThreeClones("net3");
  const bad = "file:///nonexistent/remote.git";
  for (const p of PROJECTS) {
    sh(["-C", mainOf(center, p), "remote", "set-url", "origin", bad]);
    const f = path.join(center, "projects", p, "PROJECT.md");
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(URL, bad));
  }
  const c = new Center(center);
  await c.networkRefresh(null, 6, 0);
  const errs = fetchErrors(c);
  assert.equal(errs.length, 1, errs.join("\n"));
  assert.match(errs[0], /^fetch other\//);
});

test("scan reports a missing cache, and the next pass repairs it", async () => {
  const { center, Center } = await centerWithThreeClones("net4");
  const c = new Center(center);
  await c.networkRefresh();
  const cache = cachePath(center, URL);
  fs.rmSync(cache, { recursive: true, force: true });
  const missing = (await c.scanGit()).errors.filter((e: string) => e.endsWith("git cache missing"));
  assert.equal(missing.length, 3, missing.join("\n"));
  await c.networkRefresh(null, 6, 0);
  assert.deepEqual((await c.scanGit()).errors.filter((e: string) => e.endsWith("git cache missing")), []);
});
