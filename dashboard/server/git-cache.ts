// The shared fetch cache: one blob-less bare repository per remote, in
// <center>/git-cache/<key>.git. The dashboard fetches each cache from the
// remote once, then updates every clone of that remote from the cache with a
// local fetch. Each clone lists the cache's objects in
// .git/objects/info/alternates, so that local fetch copies nothing.
//
// Clones depend on the cache's objects. The cache therefore never deletes an
// object (gc.pruneExpire=never), and git-cache/ must not be deleted by hand:
// see README.md for how to detach a clone first.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { GIT_OFFLINE_ENV, githubSlug, isDir, netLimit, gitLimit, run } from "./util.ts";

const CLONE_TIMEOUT = 1800;
const FETCH_TIMEOUT = 600;

/** github.com/<owner>/<repo> for a GitHub remote; other/<hash> for anything else. */
export function cacheKey(remote: string): string {
  const slug = githubSlug(remote.trim());
  if (slug) return `github.com/${slug}`;
  return `other/${crypto.createHash("sha1").update(remote.trim()).digest("hex").slice(0, 16)}`;
}

export function cachePath(root: string, remote: string): string {
  return path.join(root, "git-cache", `${cacheKey(remote)}.git`);
}

/** Create the cache for a remote if it does not exist. Returns [ok, cache path or error]. */
export async function ensureCache(root: string, remote: string): Promise<[boolean, string]> {
  const dest = cachePath(root, remote);
  if (isDir(dest)) return [true, dest];
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  removeStaleClones(dest);
  // Clone into a temporary name, so a cut-short clone never looks like a cache.
  const tmp = `${dest}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  const [ok, out] = await run(["git", "clone", "--bare", "--filter=blob:none",
    "--config", "maintenance.auto=false", "--config", "gc.pruneExpire=never",
    "--", remote, tmp], { timeout: CLONE_TIMEOUT, limit: netLimit });
  // A bare clone has no fetch refspec. Set it after the clone: during the
  // clone it would map refs/heads/* a second time and fail.
  const [okR, outR] = ok
    ? await run(["git", "-C", tmp, "config", "remote.origin.fetch", "+refs/heads/*:refs/heads/*"])
    : [ok, out];
  if (!okR) {
    fs.rmSync(tmp, { recursive: true, force: true });
    return [false, outR];
  }
  // A new cache counts as fetched: its clone just read the remote.
  fs.writeFileSync(path.join(tmp, "FETCH_HEAD"), "");
  try {
    fs.renameSync(tmp, dest);
  } catch (e: any) {
    // Another process (the dashboard, bin/status) made the same cache first.
    fs.rmSync(tmp, { recursive: true, force: true });
    if (!isDir(dest)) return [false, `cannot create ${dest}: ${e?.message ?? e}`];
  }
  return [true, dest];
}

/** Remove temporary clones that a killed process left next to dest. */
function removeStaleClones(dest: string): void {
  const dir = path.dirname(dest);
  const prefix = `${path.basename(dest)}.tmp-`;
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith(prefix)) continue;
    const p = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > CLONE_TIMEOUT * 1000) fs.rmSync(p, { recursive: true, force: true });
    } catch {
      // gone already
    }
  }
}

/** Fetch the cache from its remote. The only network step for every clone of that remote. */
export function fetchCache(cache: string): Promise<[boolean, string]> {
  return run(["git", "-C", cache, "-c", "maintenance.auto=false", "fetch", "--no-auto-maintenance",
    "--prune", "--tags", "--force", "origin"], { timeout: FETCH_TIMEOUT, limit: netLimit });
}

/** Seconds since the epoch of the cache's last fetch (FETCH_HEAD), or null. A file, so every process sees it. */
export function lastCacheFetch(cache: string): number | null {
  try {
    return fs.statSync(path.join(cache, "FETCH_HEAD")).mtimeMs / 1000;
  } catch {
    return null;
  }
}

function alternatesFile(clone: string): string {
  return path.join(clone, ".git", "objects", "info", "alternates");
}

function alternates(clone: string): string[] {
  try {
    return fs.readFileSync(alternatesFile(clone), "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** Let the clone borrow the cache's objects. Keeps other alternates lines. Returns true if it wrote. */
export function attachClone(clone: string, cache: string): boolean {
  const line = path.join(cache, "objects");
  const lines = alternates(clone);
  if (lines.includes(line)) return false;
  const f = alternatesFile(clone);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, [...lines, line].join("\n") + "\n");
  return true;
}

/** ok: attached and present; missing: attached but the cache is gone; detached: not attached. */
export function cacheAttached(clone: string, cache: string): "ok" | "missing" | "detached" {
  const line = path.join(cache, "objects");
  if (!alternates(clone).includes(line)) return "detached";
  return isDir(line) ? "ok" : "missing";
}

/**
 * Update the clone's origin branches and its tags from the cache, offline.
 * The clone already has every object through alternates, so this only moves
 * refs, with one `git update-ref --stdin` transaction.
 *
 * A ref changes only when the cache fetch is newer than the ref's last change
 * (its reflog file's time). So a branch that an agent fetched or pushed after
 * the cache fetch keeps its value until the cache catches up. A remote branch
 * that the cache no longer has is deleted only on the same rule. Local tags
 * that the cache does not have stay.
 */
export async function updateFromCache(clone: string, cache: string): Promise<[boolean, string]> {
  const cacheTime = lastCacheFetch(cache);
  if (cacheTime === null) return [true, ""];
  const refs = async (repo: string, prefix: string): Promise<Map<string, string> | string> => {
    const [ok, out] = await run(["git", "-C", repo, "for-each-ref", "--format=%(objectname) %(refname)", prefix],
      { limit: gitLimit, env: GIT_OFFLINE_ENV });
    if (!ok) return out;
    const m = new Map<string, string>();
    for (const ln of out.split("\n")) {
      const i = ln.indexOf(" ");
      if (i > 0) m.set(ln.slice(i + 1), ln.slice(0, i));
    }
    return m;
  };
  const [heads, cacheTags, remotes, tags] = await Promise.all([
    refs(cache, "refs/heads/"), refs(cache, "refs/tags/"), refs(clone, "refs/remotes/origin/"), refs(clone, "refs/tags/"),
  ]);
  for (const r of [heads, cacheTags, remotes, tags]) if (typeof r === "string") return [false, r];
  const H = heads as Map<string, string>, CT = cacheTags as Map<string, string>;
  const R = remotes as Map<string, string>, T = tags as Map<string, string>;
  const changedBeforeCache = (ref: string): boolean => {
    try {
      return fs.statSync(path.join(clone, ".git", "logs", ref)).mtimeMs / 1000 < cacheTime;
    } catch {
      return true; // no reflog: nothing says the clone changed it after the cache
    }
  };
  const lines: string[] = [];
  for (const [head, sha] of H) {
    const ref = `refs/remotes/origin/${head.slice("refs/heads/".length)}`;
    const cur = R.get(ref);
    if (cur !== sha && changedBeforeCache(ref)) lines.push(cur ? `update ${ref} ${sha} ${cur}` : `create ${ref} ${sha}`);
  }
  for (const [ref, cur] of R) {
    if (ref === "refs/remotes/origin/HEAD") continue;
    if (!H.has(`refs/heads/${ref.slice("refs/remotes/origin/".length)}`) && changedBeforeCache(ref)) {
      lines.push(`delete ${ref} ${cur}`);
    }
  }
  for (const [ref, sha] of CT) {
    const cur = T.get(ref);
    if (cur !== sha && changedBeforeCache(ref)) lines.push(cur ? `update ${ref} ${sha} ${cur}` : `create ${ref} ${sha}`);
  }
  if (!lines.length) return [true, ""];
  return run(["git", "-C", clone, "update-ref", "--stdin"],
    { input: Buffer.from(lines.join("\n") + "\n"), limit: gitLimit, env: GIT_OFFLINE_ENV });
}

/** Every cache under <root>/git-cache: <host>/<owner>/<repo>.git or other/<hash>.git. */
export function listCaches(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name);
      if (e.name.endsWith(".git")) out.push(p);
      else if (depth < 3) walk(p, depth + 1);
    }
  };
  if (isDir(path.join(root, "git-cache"))) walk(path.join(root, "git-cache"), 1);
  return out.sort();
}
