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
  // Clone into a temporary name, so a cut-short clone never looks like a cache.
  const tmp = `${dest}.tmp-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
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
  fs.renameSync(tmp, dest);
  return [true, dest];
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

/** Update the clone's origin refs and tags from the cache. Local, and offline: it never downloads. */
export function updateFromCache(clone: string, cache: string): Promise<[boolean, string]> {
  return run(["git", "-C", clone, "-c", "maintenance.auto=false", "fetch", "--no-auto-maintenance",
    "--prune", "--force", cache, "+refs/heads/*:refs/remotes/origin/*", "+refs/tags/*:refs/tags/*"],
  { timeout: 120, limit: gitLimit, env: GIT_OFFLINE_ENV });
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
