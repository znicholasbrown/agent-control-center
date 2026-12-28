// One snapshot of everything in a control center.
//
// Reads the durable record (PROJECT.md, goal files), the machine state (git
// worktrees under code/), the session registry (.state/harness-sessions/, written
// by bin/adapters/claude-session.sh), and optionally the network (git
// fetch, GitHub PRs and releases through `gh`). It classifies every goal
// as active, paused, needing cleanup, or finished, and every worktree by how
// far its work has travelled: local, pushed, PR open, merged, released.
//
// Rule: a failed read is not an observation. When a source cannot be read,
// the field is null and the error is listed; nothing is reported as "no
// change" or "not merged" because a command failed.
import { harnessSessionsDir } from "./state-dirs.ts";
import fs from "node:fs";
import path from "node:path";
import type { Obj } from "./util.ts";
import { readSummary } from "./summarizer.ts";
import { goalSummary, projectSummary } from "./group-summaries.ts";
import { readSessionRecord } from "./session-record.ts";
import { indexFile, readIndex, refreshIndex } from "./transcript-index.ts";
import { type WorktreeRef, worktreeLookup } from "./worktree-of.ts";
import { readRecord, resumeCommand } from "./terminal.ts";
import { attachedGoals, displayTitle, listChats, recordTitle } from "./chat.ts";
import { type DispatchView, dispatchIds, listDispatches, readMeta } from "./dispatch.ts";
import { archivedNow, snoozedUntil, turnAfter } from "./queue-state.ts";
import {
  attachClone, cacheAttached, cachePath, ensureCache, fetchCache, lastCacheFetch, listCaches, updateFromCache,
} from "./git-cache.ts";
import { linearWorkspace, ticketLinks } from "./tickets.ts";
import {
  cmpStr, escapeRe, exists, firstLine, firstParagraph, get, gh, gitOffline as git, githubSlug, globSuffix, isDir, iso, listDir, mtime,
  goalWorktrees, netLimit, normalizeStatus, now, or, parseFrontmatter, parseTime, pmap, pyInt, pyLstrip, pySlice,
  pySplitLines, pySplitWs, pyStr, pyStrip, readText, realpath, run, runRaw, section, sortedStrs, stem,
  subdirs, truthy, zipObj, gitLimit, noAutoMaintenance, GIT_OFFLINE_ENV,
} from "./util.ts";

export const STALE_DAYS = 14;          // an active goal untouched this long needs cleanup
export const SESSION_KEEP_DAYS = 14;   // sessions older than this are dropped from views
export const ENDED_KEEP_DAYS = 3;      // ended sessions stay visible this long
// Transcript bytes one scan pass may read for the session indexes. A first
// build of many indexes is spread over passes so a pass never blocks the server for long.
const INDEX_BYTES_PER_PASS = 4 << 20;

export const ARCHIVED = new Set(["done", "abandoned", "closed", "merged", "superseded", "cancelled", "canceled", "finished"]);
export const PAUSED = new Set(["paused", "planned", "blocked", "parked", "on-hold", "hold", "waiting", "queued", "backlog"]);
export const INFLIGHT = new Set(["active", "in-review", "ready-for-review", "in-progress", "review", "wip", "open"]);

const DAY = 86400;
const PR_FIELDS = "number,title,state,headRefName,baseRefName,url,isDraft,mergedAt," +
  "createdAt,updatedAt,mergeCommit,headRefOid,reviewDecision";
const BRANCH_FMT = "%(refname:lstrip=2)%1f%(objectname)%1f%(committerdate:iso-strict)%1f%(subject)%1f" +
  "%(ahead-behind:{trunk})%1f%(upstream:short)%1f%(upstream:track)";
const BUCKETS = ["inflight", "paused", "dangling", "archived"];

/** Bound the squash-merge check to branches of a reasonable size. */
export function okToCompareFiles(trunk: Obj | null): boolean {
  return truthy(trunk) && (trunk!.behind || 0) <= 3000 && (trunk!.ahead || 0) <= 200;
}

/** Review threads that wait on the PR author: not resolved, and someone else wrote the last comment. */
export function unansweredCount(
  threads: { isResolved: boolean; comments: { author: string | null }[] }[], prAuthor: string,
): number {
  return threads.filter((t) => {
    const last = t.comments[t.comments.length - 1];
    return !t.isResolved && !!last && last.author !== prAuthor;
  }).length;
}

/** One query for the review threads of several PRs of one repo, each under the alias pr<number>. */
async function reviewCounts(slug: string, numbers: number[]): Promise<[Map<number, number>, string | null]> {
  const [owner, name] = slug.split("/");
  const fields = "author { login } reviewThreads(first: 100) " +
    "{ nodes { isResolved comments(last: 1) { nodes { author { login } } } } }";
  const query = "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { " +
    numbers.map((n) => `pr${n}: pullRequest(number: ${n}) { ${fields} }`).join(" ") + " } }";
  const counts = new Map<number, number>();
  const [ok, out] = await gh(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`], 60);
  if (!ok) return [counts, pySlice(out, 160)];
  try {
    const found: Obj = JSON.parse(out).data.repository;
    for (const n of numbers) {
      const p = found[`pr${n}`];
      if (!p) continue;
      const threads = p.reviewThreads.nodes.map((t: Obj) => ({
        isResolved: t.isResolved, comments: t.comments.nodes.map((c: Obj) => ({ author: c.author?.login ?? null })),
      }));
      counts.set(n, unansweredCount(threads, p.author?.login ?? ""));
    }
  } catch {
    return [counts, pySlice(out, 160)];
  }
  return [counts, null];
}

/** Seconds between network passes, and the age at which a cache counts as stale. */
export const NETWORK_EVERY = 600;

/** The fetch error lines that matter: "!", "error", "fatal". */
function fetchError(out: string): string {
  const lines = pySplitLines(out);
  const bad = lines.filter((ln) => /^(!|error|fatal)/.test(pyLstrip(ln))).map(pyStrip);
  return bad.slice(0, 3).join("; ") || lines[lines.length - 1] || "";
}

export class NetState {
  prs: Record<string, Obj[]> = {};                 // slug -> PRs
  releases: Record<string, Obj | null> = {};       // slug -> latest GitHub release
  fetched: Record<string, string> = {};            // clone path -> iso time of last good fetch
  fetchFailed: Record<string, string> = {};        // clone path -> iso time of last failed fetch
  du: Record<string, number> = {};                 // code/<repo> path -> size in KB
  errors: string[] = [];
  at: number | null = null;
  running = false;
  ghOk: boolean | null = null;
}

export interface GitScan {
  projects: Obj[];
  repos: Obj[];
  worktrees: Obj[];
  errors: string[];
  at: string | null;
  seconds: number;
}

type Reason = { code: string; text: string };

/**
 * A goal's title: the first paragraph of its Goal section, else the "# " heading when it is
 * not just the slug (a goal made with a name on the status page), else the slug.
 */
export function goalTitle(text: string, slug: string): string {
  const heading = /^# +(.+?)\s*$/m.exec(text.replace(/^---\n[\s\S]*?\n---\n/, ""))?.[1] ?? "";
  return firstParagraph(section(text, "Goal")) || (heading && heading !== slug ? heading : slug);
}

/**
 * The state of a chat's session that no terminal holds. ended: it came from a
 * terminal whose record is gone by age, and no turn ran in the chat since.
 */
const dispatchState = (v: DispatchView): string => v.running ? "working" : v.failed ? "needs-you"
  : v.turns === 0 && v.meta.adopted_at && !v.meta.taken_at ? "ended" : "waiting";

/** The worktree ids that the sessions wrote to (their `writes`), newest write first. */
function writtenWorktrees(sessions: Obj[]): string[] {
  const at = new Map<string, string>();
  for (const s of sessions) {
    for (const w of s.writes ?? []) if ((at.get(w.worktree_id) ?? "") < w.last_at) at.set(w.worktree_id, w.last_at);
  }
  return [...at].sort((a, b) => cmpStr(b[1], a[1])).map(([id]) => id);
}

export class Center {
  root: string;
  net = new NetState();
  private maintRunning = false;
  private memo = new Map<string, Promise<any>>();
  private squash = new Map<string, Promise<boolean | null>>(); // never stale: keyed by both shas
  private indexed = new Map<string, string>(); // harness id -> names, sizes and times of its transcripts when last read to the end
  // harness id -> its writes by worktree, for one state of its index file and one list of worktrees
  private writesOf = new Map<string, { key: string; writes: Obj[]; last_item_at: string | null; subagents: number }>();
  // The path lookup of one list of worktrees; kept across scans so that each written path is resolved once.
  private lookupOf: { key: string; fn: (p: string) => WorktreeRef | null } | null = null;
  /** Transcript bytes one scan pass may read for the session indexes; tests set a small value. */
  indexBytesPerPass = INDEX_BYTES_PER_PASS;

  constructor(root: string) {
    this.root = realpath(root);
  }

  // ---- discovery ----------------------------------------------------------
  name(): string {
    return this.identity("name") ?? path.basename(this.root);
  }

  /** One key=value line of .control-center (name, icon, color), or null. */
  identity(key: string): string | null {
    try {
      for (const ln of pySplitLines(readText(path.join(this.root, ".control-center")))) {
        if (ln.startsWith(`${key}=`)) return pyStrip(ln.slice(key.length + 1)) || null;
      }
    } catch {
      // fall through
    }
    return null;
  }

  projects(): Obj[] {
    const out: Obj[] = [];
    const pdir = path.join(this.root, "projects");
    const slugs = listDir(pdir).filter((n) => exists(path.join(pdir, n, "PROJECT.md"))).sort(cmpStr);
    for (const slug of slugs) {
      const dir = path.join(pdir, slug);
      let text: string;
      try {
        text = readText(path.join(dir, "PROJECT.md"));
      } catch {
        continue;
      }
      const fm = parseFrontmatter(text);
      const repos: Obj[] = [];
      const list = or(get(fm, "repos"), []);
      for (const r of Array.isArray(list) ? list : []) {
        if (r && typeof r === "object" && !Array.isArray(r) && truthy(r.name)) repos.push(r);
      }
      out.push({
        slug,
        name: or(get(fm, "name"), slug),
        status: normalizeStatus(or(get(fm, "status"), "active")),
        extends: get(fm, "extends"),
        tracker: get(fm, "tracker"),
        repos,
        dir,
        goal: firstParagraph(section(text, "Goal")),
        has_outcome: truthy(section(text, "Outcome")),
        code_exists: isDir(path.join(dir, "code")),
        // Look in the page: a Lucide icon name and a color name (see actions.PROJECT_COLORS).
        icon: get(fm, "icon") ?? null,
        color: get(fm, "color") ?? null,
      });
    }
    return out;
  }

  /** Every code/<repo>/main clone, with its manifest entry. */
  clones(projects: Obj[]): Obj[] {
    const out: Obj[] = [];
    for (const pr of projects) {
      const code = path.join(pr.dir, "code");
      const manifest = new Map<string, Obj>();
      for (const r of pr.repos) manifest.set(r.name, r);
      const names = new Set<string>(manifest.keys());
      if (isDir(code)) for (const d of subdirs(code)) names.add(d);
      for (const name of sortedStrs([...names])) {
        const main = path.join(code, name, "main");
        const entry = manifest.get(name) ?? {};
        out.push({
          project: pr.slug, repo: name, main,
          cloned: exists(path.join(main, ".git")),
          remote: get(entry, "remote"),
          default_branch: get(entry, "default_branch"),
          role: get(entry, "role"),
          release: get(entry, "release"),
          release_tag_match: get(entry, "release_tag_match"),
        });
      }
    }
    return out;
  }

  // ---- memoized git ------------------------------------------------------
  private m<T>(key: string, fn: () => Promise<T>): Promise<T> {
    let p = this.memo.get(key);
    if (!p) {
      p = fn();
      this.memo.set(key, p);
    }
    return p;
  }

  isAncestor(repo: string, a: string, b: string): Promise<boolean | null> {
    return this.m(JSON.stringify(["anc", repo, a, b]), async () => {
      const r = await runRaw(["git", "-C", repo, "merge-base", "--is-ancestor", a, b],
        { env: GIT_OFFLINE_ENV, timeout: 20, limit: gitLimit });
      if (r.error !== null) return null;
      return r.code === 0 ? true : r.code === 1 ? false : null;
    });
  }

  // ---- network -------------------------------------------------------------
  async networkRefresh(projects?: Obj[] | null, workers = 6, maxAge = NETWORK_EVERY): Promise<void> {
    if (this.net.running) return;
    this.net.running = true;
    const errors: string[] = [];
    try {
      projects = truthy(projects) ? projects! : this.projects();
      const clones = this.clones(projects).filter((c) => c.cloned);

      // One network fetch per remote, into its shared cache (git-cache.ts);
      // then every clone of that remote updates from the cache offline.
      const groups = new Map<string, { remote: string; clones: Obj[] }>();
      const remotes = await Promise.all(clones.map((c) => this.cloneRemote(c)));
      clones.forEach((c, i) => {
        const remote = remotes[i];
        if (!remote) {
          errors.push(`fetch ${c.project}/${c.repo}: no origin remote`);
          return;
        }
        const key = cachePath(this.root, remote);
        if (!groups.has(key)) groups.set(key, { remote, clones: [] });
        groups.get(key)!.clones.push(c);
      });
      await pmap([...groups.values()], workers, async (g) => {
        const failed = (out: string) => {
          errors.push(`fetch ${path.relative(path.join(this.root, "git-cache"), cachePath(this.root, g.remote))
            .replace(/\.git$/, "")}: ${fetchError(out)}`);
          for (const c of g.clones) this.net.fetchFailed[c.main] = iso(now())!;
        };
        const [okC, cache] = await ensureCache(this.root, g.remote);
        if (!okC) return failed(cache);
        const last = lastCacheFetch(cache);
        if (last === null || now() - last > maxAge) {
          const [ok, out] = await fetchCache(cache);
          if (!ok) return failed(out);
        }
        const at = iso(lastCacheFetch(cache));
        await pmap(g.clones, 8, async (c) => {
          await noAutoMaintenance(c.main);
          attachClone(c.main, cache);
          const [ok, out] = await updateFromCache(c.main, cache);
          if (ok) {
            if (at) this.net.fetched[c.main] = at;
            delete this.net.fetchFailed[c.main];
          } else {
            errors.push(`update ${c.project}/${c.repo} from git-cache: ${fetchError(out)}`);
            this.net.fetchFailed[c.main] = iso(now())!;
          }
        });
      });

      const dirs: string[] = [];
      for (const pr of projects) {
        const code = path.join(pr.dir, "code");
        if (isDir(code)) for (const r of subdirs(code)) dirs.push(path.join(code, r));
      }
      await pmap(dirs, workers, async (d) => {
        const [ok, out] = await run(["du", "-sk", d], { timeout: 180, limit: netLimit });
        if (ok && out) this.net.du[d] = pyInt(pySplitWs(out)[0]);
      });

      const [authOk] = await run(["gh", "auth", "status"], { timeout: 20 });
      this.net.ghOk = authOk;
      if (!authOk) {
        errors.push("gh is not signed in, so PR and release data is missing");
        return;
      }

      const slugOf = await Promise.all(clones.map((c) => this.remoteSlug(c)));
      const slugs = sortedStrs([...new Set(slugOf.filter((s): s is string => !!s))]);
      const branches = new Map<string, Set<string>>();
      const lists = await Promise.all(clones.map((c, i) =>
        slugOf[i] ? git(c.main, ["worktree", "list", "--porcelain"]) : Promise.resolve(null)));
      clones.forEach((_c, i) => {
        const s = slugOf[i];
        const res = lists[i];
        if (!s || !res) return;
        const [ok, out] = res;
        for (const ln of ok ? pySplitLines(out) : []) {
          if (ln.startsWith("branch refs/heads/")) {
            if (!branches.has(s)) branches.set(s, new Set());
            branches.get(s)!.add(ln.slice("branch refs/heads/".length));
          }
        }
      });

      const prsFor = async (slug: string) => {
        const found = new Map<number, Obj>();
        const errs: string[] = [];
        for (const extra of [["--author", "@me", "--limit", "400"], ["--limit", "150"]]) {
          const [ok, out] = await gh(["pr", "list", "-R", slug, "--state", "all", ...extra, "--json", PR_FIELDS], 90);
          if (ok) for (const p of JSON.parse(out || "[]")) found.set(p.number, p);
          else errs.push(`gh pr list ${slug}: ${pySlice(out, 160)}`);
        }
        const heads = new Set([...found.values()].map((p) => p.headRefName));
        const missing = sortedStrs([...(branches.get(slug) ?? [])].filter((b) => !heads.has(b))).slice(0, 40);
        for (const b of missing) {
          const [ok, out] = await gh(["pr", "list", "-R", slug, "--state", "all", "--head", b,
            "--limit", "3", "--json", PR_FIELDS], 60);
          if (ok) for (const p of JSON.parse(out || "[]")) found.set(p.number, p);
        }
        // Only a PR on a worktree's branch is shown, so only those are asked about.
        const local = branches.get(slug);
        const open = [...found.values()].filter((p) => p.state === "OPEN" && local?.has(p.headRefName))
          .map((p) => p.number).slice(0, 100);
        let counts = new Map<number, number>();
        if (open.length) {
          const [got, err] = await reviewCounts(slug, open);
          counts = got;
          if (err !== null) errs.push(`gh api graphql ${slug}: ${err}`);
        }
        const before = new Map((this.net.prs[slug] ?? []).map((p) => [p.number, p.unanswered ?? null]));
        for (const p of found.values()) {
          p.unanswered = p.state === "OPEN" ? counts.get(p.number) ?? before.get(p.number) ?? null : null;
        }
        let rel: Obj | null = null;
        const [ok, out] = await gh(["release", "list", "-R", slug, "--limit", "1", "--exclude-drafts",
          "--exclude-pre-releases", "--json", "tagName,name,publishedAt,isLatest"], 60);
        if (ok) {
          const lst = JSON.parse(out || "[]");
          rel = lst.length ? lst[0] : {};
        } else {
          errs.push(`gh release list ${slug}: ${pySlice(out, 160)}`);
        }
        return { slug, prs: [...found.values()], rel, errs };
      };

      for (const r of await pmap(slugs, workers, prsFor)) {
        this.net.prs[r.slug] = r.prs;
        this.net.releases[r.slug] = r.rel;
        errors.push(...r.errs);
      }
    } finally {
      this.net.errors = errors;
      this.net.at = now();
      this.net.running = false;
      this.memo.clear();
    }
  }

  /**
   * Git maintenance for every clone, one clone at a time. Auto maintenance is
   * off in these clones (see noAutoMaintenance), so packs from each fetch pile
   * up until this runs. `gc --auto` does nothing until a threshold is reached.
   * GIT_NO_LAZY_FETCH stops it from downloading a missing object. gc runs in the
   * foreground, so two clones never repack at the same time.
   */
  async maintainClones(projects?: Obj[] | null): Promise<void> {
    if (this.maintRunning) return;
    this.maintRunning = true;
    try {
      projects = truthy(projects) ? projects! : this.projects();
      for (const c of this.clones(projects).filter((c) => c.cloned)) {
        await noAutoMaintenance(c.main);
        const [ok, out] = await run(["git", "-C", c.main, "-c", "gc.autoDetach=false", "gc", "--auto", "--quiet"],
          { timeout: 900, env: GIT_OFFLINE_ENV });
        if (!ok) console.error(`dashboard: git gc ${c.project}/${c.repo}: ${pySlice(out, 200)}`);
      }
      // The caches never delete objects (gc.pruneExpire=never), so gc only packs them.
      for (const cache of listCaches(this.root)) {
        const [ok, out] = await run(["git", "-C", cache, "-c", "gc.autoDetach=false", "gc", "--auto", "--quiet"],
          { timeout: 900, env: GIT_OFFLINE_ENV });
        if (!ok) console.error(`dashboard: git gc ${cache}: ${pySlice(out, 200)}`);
      }
    } finally {
      this.maintRunning = false;
    }
  }

  /** The clone's origin URL, or the manifest's remote when the clone has none. */
  async cloneRemote(c: Obj): Promise<string | null> {
    const [ok, out] = await git(c.main, ["config", "--get", "remote.origin.url"]);
    if (ok && out) return out;
    return truthy(c.remote) ? pyStr(c.remote) : null;
  }

  async remoteSlug(c: Obj): Promise<string | null> {
    const s = githubSlug(c.remote);
    if (s) return s;
    const [ok, out] = await git(c.main, ["remote", "get-url", "origin"]);
    return ok ? githubSlug(out) : null;
  }

  // ---- worktrees -----------------------------------------------------------
  async trunkRef(c: Obj): Promise<string> {
    if (truthy(c.default_branch)) return `origin/${pyStr(c.default_branch)}`;
    const [ok, out] = await git(c.main, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    return ok && out ? out : "origin/main";
  }

  /** One call per clone: head, trunk distance, and upstream state of every local branch. */
  async branchTable(main: string, trunk: string): Promise<Map<string, Obj>> {
    const [ok, out] = await git(main, ["for-each-ref", "--format=" + BRANCH_FMT.replace("{trunk}", trunk), "refs/heads"]);
    const table = new Map<string, Obj>();
    if (!ok) return table;
    for (const ln of pySplitLines(out)) {
      const f = [...ln.split("\x1f"), "", "", "", "", "", "", ""].slice(0, 7); // a stripped line loses trailing \x1f
      const [name, sha, when, subj, ab, up, track] = f;
      let ahead: number | null = null;
      let behind: number | null = null;
      if (pyStrip(ab)) {
        const [a, b] = pySplitWs(ab);
        ahead = pyInt(a);
        behind = pyInt(b);
      }
      const ua = /ahead (\d+)/.exec(track);
      const ub = /behind (\d+)/.exec(track);
      table.set(name, {
        head: { sha, subject: subj, date: when },
        trunk: ahead !== null ? { ref: trunk, ahead, behind } : null,
        upstream: up || null, upstream_gone: track.includes("gone"),
        upstream_ahead: ua ? pyInt(ua[1]) : 0,
        upstream_behind: ub ? pyInt(ub[1]) : 0,
      });
    }
    return table;
  }

  async scanWorktree(c: Obj, wt: Obj, trunk: string, remoteBranches: Set<string>, branches: Map<string, Obj>): Promise<Obj> {
    const p: string = wt.path;
    const rec: Obj = {
      id: `${c.project}/${c.repo}/${path.basename(p)}`,
      project: c.project, repo: c.repo, name: path.basename(p),
      path: p, is_main: realpath(p) === realpath(c.main),
      branch: get(wt, "branch"), missing: !exists(p),
      prunable: get(wt, "prunable"), locked: get(wt, "locked"),
      errors: [],
    };
    const base = realpath(path.join(this.root, "projects", c.project));
    const rel = path.relative(base, realpath(p));
    rec.rel = rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel) ? p : rel || ".";
    if (rec.missing) {
      if (truthy(rec.branch)) {
        const [ok, out] = await git(c.main, ["rev-list", "--count", `refs/heads/${rec.branch}`, "--not", "--remotes=origin"]);
        rec.local_only = ok ? pyInt(out) : null;
      }
      return rec;
    }
    const b = branches.get(or(rec.branch, ""));
    if (b) {
      Object.assign(rec, structuredClone(b));
    } else { // detached HEAD, or the batch read failed: ask this worktree directly
      let [ok, out] = await git(p, ["log", "-1", "--format=%H%x1f%s%x1f%cI"]);
      if (ok && out) rec.head = zipObj(["sha", "subject", "date"], out.split("\x1f"));
      [ok, out] = await git(p, ["rev-list", "--left-right", "--count", `${trunk}...HEAD`]);
      if (ok) {
        const [behind, ahead] = pySplitWs(out);
        rec.trunk = { ref: trunk, ahead: pyInt(ahead), behind: pyInt(behind) };
      } else {
        rec.trunk = null;
        rec.errors.push(`cannot compare with ${trunk}`);
      }
    }
    if (rec.is_main) { // read-only reference checkout: skip the slow status walk
      rec.dirty = null;
      rec.untracked = null;
    } else {
      const [ok, out] = await git(p, ["--no-optional-locks", "status", "--porcelain=v1"]);
      if (ok) {
        const lines = pySplitLines(out);
        rec.dirty = lines.filter((ln) => !ln.startsWith("??")).length;
        rec.untracked = lines.filter((ln) => ln.startsWith("??")).length;
      } else {
        rec.dirty = null;
        rec.untracked = null;
        rec.errors.push("git status failed");
      }
    }
    // commits that exist on no origin ref; skip the walk when the answer is known
    const tr = rec.trunk || {};
    if (tr.ahead === 0 || (String(or(rec.upstream, "")).startsWith("origin/") && !rec.upstream_gone
      && rec.upstream_ahead === 0)) {
      rec.local_only = 0;
    } else {
      const [ok, out] = await git(p, ["rev-list", "--count", "HEAD", "--not", "--remotes=origin"]);
      rec.local_only = ok ? pyInt(out) : null;
    }
    rec.remote_branch = truthy(rec.branch) ? remoteBranches.has(rec.branch) : false;
    const gd = path.join(p, ".git");
    let idx: string | null = null;
    try {
      const st = fs.statSync(gd);
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)/.exec(pyStrip(readText(gd)));
        if (m) idx = path.join(m[1], "index");
      } else if (st.isDirectory()) {
        idx = path.join(gd, "index");
      }
    } catch {
      // no .git
    }
    const times = [idx ? mtime(idx) : null, parseTime(get(rec.head, "date"))].filter((t): t is number => t !== null);
    rec.last_activity = times.length ? iso(Math.max(...times)) : null;
    return rec;
  }

  // ---- release info per repo ------------------------------------------------
  async releaseInfo(c: Obj, slug: string | null, trunk: string): Promise<Obj> {
    const mode = pyStr(or(c.release, "auto")).toLowerCase();
    const info: Obj = { mode, tag: null };
    if (mode === "none") return info;
    const ghRel = slug ? get(this.net.releases, slug) : null;
    let tag: string | null = null;
    if ((mode === "auto" || mode === "github") && truthy(ghRel)) {
      tag = get(ghRel, "tagName");
      Object.assign(info, {
        source: "github", name: or(get(ghRel, "name"), tag), date: get(ghRel, "publishedAt"),
        url: `https://github.com/${slug}/releases/tag/${pyStr(tag)}`,
      });
    }
    if (!truthy(tag) && (mode === "auto" || mode === "tags")) {
      const args = ["describe", "--tags", "--abbrev=0"];
      if (truthy(c.release_tag_match)) args.push("--match", pyStr(c.release_tag_match));
      else args.push("--match", "v[0-9]*", "--match", "[0-9]*", "--match", "*-[0-9]*.[0-9]*");
      const [ok, out] = await git(c.main, [...args, trunk]);
      if (ok && out) {
        tag = out;
        const [ok2, when] = await git(c.main, ["log", "-1", "--format=%cI", tag]);
        Object.assign(info, {
          source: "tag", name: tag, date: ok2 ? when : null,
          url: slug ? `https://github.com/${slug}/releases/tag/${tag}` : null,
        });
      }
    }
    info.tag = tag;
    if (truthy(tag)) {
      let [ok, out] = await git(c.main, ["rev-list", "--count", "--first-parent", `${tag}..${trunk}`]);
      info.unreleased_count = ok ? pyInt(out) : null;
      [ok, out] = await git(c.main, ["log", "--first-parent", "-n", "40", "--format=%H%x1f%s%x1f%cI%x1f%an", `${tag}..${trunk}`]);
      info.unreleased = ok
        ? pySplitLines(out).map((ln) => zipObj(["sha", "subject", "date", "author"], ln.split("\x1f")))
        : null;
    }
    return info;
  }

  // ---- full scan -------------------------------------------------------------
  async scan(project: string | null = null, workers = 8): Promise<Obj> {
    return this.assemble(await this.scanGit(project, workers), project);
  }

  /** The slow pass: every clone and worktree. Cache this; assemble() is cheap. */
  async scanGit(project: string | null = null, workers = 8): Promise<GitScan> {
    const t0 = Date.now();
    let projects = this.projects();
    if (project) projects = projects.filter((p) => p.slug === project);
    const clones = this.clones(projects);
    const errors: string[] = [];
    const repos = new Map<string, Obj>();
    type Job = [Obj, Obj, string, Set<string>, Map<string, Obj>];
    const jobs: Job[] = [];

    const discovered = await pmap(clones, workers, async (c) => {
      if (!c.cloned) return null;
      const [trunk, slug] = await Promise.all([this.trunkRef(c), this.remoteSlug(c)]);
      c.trunk = trunk;
      c.slug = slug;
      const [[okR, outR], [okW, outW], branches] = await Promise.all([
        git(c.main, ["for-each-ref", "--format=%(refname:strip=3)", "refs/remotes/origin"]),
        git(c.main, ["worktree", "list", "--porcelain"]),
        this.branchTable(c.main, trunk),
      ]);
      return { trunk, slug, remote: okR ? new Set(pySplitLines(outR)) : new Set<string>(), okW, outW, branches };
    });

    const cacheStates = await Promise.all(clones.map(async (c) => {
      if (!c.cloned) return null;
      const remote = await this.cloneRemote(c);
      return remote ? cacheAttached(c.main, cachePath(this.root, remote)) : null;
    }));
    clones.forEach((c, i) => {
      c.cache = cacheStates[i];
      if (c.cache === "missing") errors.push(`${c.project}/${c.repo}: git cache missing`);
    });

    clones.forEach((c, i) => {
      const d = discovered[i];
      if (!d) return;
      if (!d.okW) {
        errors.push(`${c.project}/${c.repo}: git worktree list failed`);
        return;
      }
      let cur: Obj = {};
      const entries: Obj[] = [];
      for (const ln of [...pySplitLines(d.outW), ""]) {
        if (!ln) {
          if (truthy(cur)) entries.push(cur);
          cur = {};
        } else if (ln.startsWith("worktree ")) cur.path = ln.slice(9);
        else if (ln.startsWith("branch refs/heads/")) cur.branch = ln.slice("branch refs/heads/".length);
        else if (ln.startsWith("prunable")) cur.prunable = ln.slice(9) || true;
        else if (ln.startsWith("locked")) cur.locked = ln.slice(7) || true;
        else if (ln === "detached") cur.detached = true;
      }
      for (const e of entries) jobs.push([c, e, d.trunk, d.remote, d.branches]);
      const key = d.slug || c.main;
      if (!repos.has(key)) {
        repos.set(key, { key, slug: d.slug, name: c.repo, remote: c.remote, projects: [], clone: c, trunk: d.trunk });
      }
      repos.get(key)!.projects.push(c.project);
    });

    const worktrees = await pmap(jobs, workers, (j) => this.scanWorktree(...j));

    await pmap([...repos.values()], workers, async (r) => {
      const c = r.clone;
      delete r.clone;
      const [[ok, out], release, [okB, outB]] = await Promise.all([
        git(c.main, ["log", "-1", "--format=%H%x1f%s%x1f%cI", r.trunk]),
        this.releaseInfo(c, r.slug, r.trunk),
        git(c.main, ["rev-list", "--count", `HEAD..${r.trunk}`]),
      ]);
      r.trunk_head = ok && out ? zipObj(["sha", "subject", "date"], out.split("\x1f")) : null;
      r.default_branch = afterSlash(r.trunk);
      r.release = release;
      r.fetched_at = get(this.net.fetched, c.main);
      r.cache = c.cache;
      r.main = c.main;
      r.main_behind = okB ? pyInt(outB) : null;
    });

    const repoByClone = new Map<string, Obj | undefined>();
    for (const c of clones) if (truthy(c.trunk)) repoByClone.set(c.main, repos.get(c.slug || c.main));
    const cloneByKey = new Map<string, Obj>();
    for (const c of clones) cloneByKey.set(JSON.stringify([c.project, c.repo]), c);

    await pmap(worktrees, workers, async (w) => {
      const c = cloneByKey.get(JSON.stringify([w.project, w.repo]))!;
      await this.deriveWorktree(w, c, repoByClone.get(c.main) ?? null);
    });

    return {
      projects, repos: [...repos.values()].sort((a, b) => cmpStr(a.name, b.name)),
      worktrees, errors, at: iso(now()),
      seconds: Math.round((Date.now() - t0) / 10) / 100,
    };
  }

  /** The fast pass: re-read goal files and sessions, classify, count. */
  async assemble(g: GitScan, project: string | null = null): Promise<Obj> {
    let projects = this.projects();
    if (project) projects = projects.filter((p) => p.slug === project);
    const worktrees: Obj[] = structuredClone(g.worktrees);
    const sessions = await this.sessions(worktrees, projects);
    const chats = this.chats(sessions);
    // An archived chat asks for nothing: its sessions do not count as waiting or lost.
    const archived = new Set(chats.filter((c) => c.archived).map((c) => c.id));
    for (const s of sessions) s.archived = archived.has(s.chat_id);
    const goals = this.goals(projects, worktrees, sessions, chats);
    this.attachGoals(worktrees, goals);

    const projectReports = this.projectReports(projects, worktrees, goals);
    const counts: Obj = {};
    for (const b of BUCKETS) counts[b] = goals.filter((t) => t.bucket === b).length;
    counts.clone_cleanup = projectReports.reduce((n, p) => n + p.clones.filter((c: Obj) => truthy(c.flags)).length, 0);
    counts.waiting_sessions = sessions.filter((s) => !s.archived && ["waiting", "needs-you"].includes(s.state)).length;
    counts.live_sessions = sessions.filter((s) => ["working", "waiting", "needs-you", "idle"].includes(s.state)).length;
    counts.removable = worktrees.filter((w) => truthy(get(w.cleanup, "suggested"))).length;
    const wkey = (w: Obj) => [w.project, w.repo, !w.is_main, w.name];
    return {
      center: { name: this.name(), root: this.root, icon: this.identity("icon"), color: this.identity("color") },
      scanned_at: g.at,
      assembled_at: iso(now()),
      scan_seconds: g.seconds,
      network: { at: iso(this.net.at), running: this.net.running, gh_ok: this.net.ghOk, errors: this.net.errors },
      errors: [...g.errors, ...this.oldDataErrors(projects)],
      stale_days: STALE_DAYS,
      projects: projectReports,
      repos: g.repos,
      worktrees: worktrees.sort((a, b) => cmpTuple(wkey(a), wkey(b))),
      goals,
      harness_sessions: sessions,
      sessions: chats,
      counts,
    };
  }

  /**
   * Folders and records from before the rename to goals. The page would show
   * them as empty, so each kind is one error that names the fix.
   */
  oldDataErrors(projects: Obj[]): string[] {
    const old = "from before the rename to goals; run bin/migrate-goals";
    const out: string[] = [];
    for (const pr of projects) {
      if (isDir(path.join(pr.dir, "handoffs"))) out.push(`projects/${pr.slug}/handoffs/: a folder ${old}`);
      // The single key worktree: became the list worktrees:, which the scan reads alone.
      const n = globSuffix(path.join(pr.dir, "goals"), ".md").filter((f) => {
        try {
          return "worktree" in parseFrontmatter(readText(f));
        } catch {
          return false;
        }
      }).length;
      if (n) out.push(`projects/${pr.slug}/goals/: ${n} goal ${n === 1 ? "file uses" : "files use"} the old key worktree:, from before a goal had a list of worktrees; run bin/migrate-goals`);
    }
    const hasTask = (o: unknown) => typeof o === "object" && o !== null && "task" in o;
    const sdir = harnessSessionsDir(this.root);
    let sessions = 0;
    for (const n of isDir(sdir) ? fs.readdirSync(sdir) : []) {
      if (!n.endsWith(".json")) continue;
      try {
        if (hasTask(JSON.parse(fs.readFileSync(path.join(sdir, n), "utf8")))) sessions++;
      } catch {
        // a torn record: sessions() skips it too
      }
    }
    const dispatches = dispatchIds(this.root).filter((id) => hasTask(readMeta(this.root, id))).length;
    const chats = listChats(this.root).filter((m) => Array.isArray(m.events) && m.events.some(hasTask)).length;
    for (const [where, n] of [[".state/harness-sessions/", sessions], [".state/dispatch/", dispatches], [".state/sessions/", chats]] as const) {
      if (n) out.push(`${where}: ${n} ${n === 1 ? "record" : "records"} ${old}`);
    }
    return out;
  }

  // ---- merge, release, cleanup for one worktree ---------------------------
  async deriveWorktree(w: Obj, c: Obj, repo: Obj | null): Promise<void> {
    const slug: string | null = get(c, "slug");
    const trunk: string = c.trunk;
    const dflt = afterSlash(trunk);
    const haveNet = truthy(this.net.ghOk) && slug !== null && slug in this.net.prs;
    let pr: Obj | null = null;
    if (truthy(w.branch) && haveNet) {
      const cands = this.net.prs[slug!].filter((p) => p.headRefName === w.branch);
      const key = (p: Obj) => [p.state === "OPEN", or(get(p, "createdAt"), "")];
      cands.sort((a, b) => cmpTuple(key(b), key(a)));
      pr = cands.length ? cands[0] : null;
    }
    if (pr) {
      w.pr = {};
      for (const k of ["number", "title", "state", "baseRefName", "url", "isDraft", "mergedAt", "reviewDecision", "headRefOid", "unanswered"]) {
        w.pr[k] = get(pr, k);
      }
      w.pr.mergeCommit = get(or(get(pr, "mergeCommit"), {}), "oid");
    }
    if (w.missing) {
      w.merge = { state: "missing", label: "Folder is missing" };
      const lo = get(w, "local_only");
      if (lo === 0 || !truthy(w.branch)) {
        w.cleanup = { safe: true, suggested: true, reason: "Only the git record is left" };
      } else {
        w.cleanup = {
          safe: false, suggested: false,
          reason: truthy(lo) ? "Folder is missing; its branch has unpushed commits"
            : "Folder is missing; cannot tell whether its branch is pushed",
        };
      }
      return;
    }
    if (w.is_main) {
      w.merge = { state: "trunk", label: `Reference checkout of ${dflt}` };
      w.cleanup = { safe: false, suggested: false, reason: "Reference checkout" };
      return;
    }

    const tr: Obj = w.trunk || {};
    const ahead = get(tr, "ahead");
    const head = get(w.head, "sha");
    let localOnly = get(w, "local_only");
    const mergeOid = (p: Obj) => get(or(get(p, "mergeCommit"), {}), "oid");
    // A merged PR describes this worktree only if it holds the current head. A branch
    // name reused after an old PR merged must not read as merged.
    if (pr && pr.state === "MERGED" && truthy(head) && ahead !== 0) {
      const ph = get(pr, "headRefOid");
      const mc = mergeOid(pr);
      const holds = head === ph
        || (truthy(ph) && truthy(await this.isAncestor(c.main, head, ph)))
        || (truthy(mc) && truthy(await this.isAncestor(c.main, head, mc)));
      if (!holds) {
        w.pr.stale = true;
        w.pr_note = `PR #${pyStr(pr.number)} merged an earlier version of this branch`;
        pr = null;
      }
    }
    if (pr && pr.state === "MERGED" && truthy(head) && head === get(pr, "headRefOid")) {
      localOnly = 0; // squash-merged and branch deleted: the PR holds these commits
    }
    w.local_only_effective = localOnly;

    let m: Obj;
    let mergedCommit: string | null = null;
    if (pr && pr.state === "MERGED") {
      const base = get(pr, "baseRefName");
      const mc = mergeOid(pr);
      if (base === dflt) {
        m = { state: "merged", into: dflt, via: "pr", label: `Merged into ${dflt}` };
        mergedCommit = mc;
      } else {
        const inTrunk = truthy(mc) ? await this.isAncestor(c.main, mc, trunk) : null;
        if (inTrunk) {
          m = { state: "merged", into: dflt, via: `base ${pyStr(base)}`, label: `Merged into ${pyStr(base)}, which is in ${dflt}` };
          mergedCommit = mc;
        } else {
          // the base may have been squash-merged into trunk after this PR landed in it
          const bpr = (this.net.prs[slug!] ?? []).find((x) => x.headRefName === base
            && x.state === "MERGED" && get(x, "baseRefName") === dflt
            && or(get(x, "mergedAt"), "") >= or(get(pr!, "mergedAt"), ""));
          if (bpr) {
            m = {
              state: "merged", into: dflt, via: `base ${pyStr(base)}`,
              label: `Merged into ${pyStr(base)}, which merged into ${dflt} (PR #${pyStr(bpr.number)})`,
            };
            mergedCommit = mergeOid(bpr);
          } else {
            m = { state: "merged-elsewhere", into: base, via: "pr", label: `Merged into ${pyStr(base)}, not yet in ${dflt}` };
          }
        }
      }
    } else if (ahead === 0 && truthy(head)) {
      if (pr && pr.state === "OPEN") {
        m = { state: "open", into: get(pr, "baseRefName"), label: "PR open, no commits" };
      } else if (truthy(w.remote_branch) || pr !== null) {
        m = { state: "merged", into: dflt, via: "ancestry", label: `Commits are in ${dflt}` };
        mergedCommit = head;
      } else if (haveNet) {
        m = { state: "fresh", label: "No commits yet" };
      } else {
        m = { state: "fresh", label: "No commits yet" };
      }
    } else if (pr && pr.state === "OPEN") {
      m = {
        state: "open", into: get(pr, "baseRefName"),
        label: `PR #${pyStr(pr.number)} ${truthy(pr.isDraft) ? "draft" : "open"}`
          + (get(pr, "baseRefName") !== dflt ? ` into ${pyStr(pr.baseRefName)}` : ""),
      };
    } else if (pr && pr.state === "CLOSED") {
      m = { state: "closed", label: `PR #${pyStr(pr.number)} closed without merging` };
    } else if (ahead === null) {
      m = { state: "unknown", label: "Unknown" };
    } else {
      const key = JSON.stringify([c.main, head, or(get(get(repo, "trunk_head"), "sha"), trunk)]);
      if (!this.squash.has(key)) {
        this.squash.set(key, okToCompareFiles(tr) ? Center.changesInTrunk(w.path, trunk) : Promise.resolve(null));
      }
      if (truthy(await this.squash.get(key))) {
        m = { state: "merged", into: dflt, via: "patch", label: `Changes are in ${dflt}` };
      } else if (truthy(w.remote_branch)) {
        m = { state: "pushed", label: haveNet ? "Pushed, no PR" : "Pushed (PR state unknown)" };
        if (truthy(localOnly)) m.label += `; ${localOnly} more commit${localOnly !== 1 ? "s" : ""} not pushed`;
      } else if (truthy(w.upstream_gone)) {
        m = { state: "gone", label: "Remote branch deleted, not merged" };
      } else {
        m = { state: "local", label: "Not pushed" };
      }
    }
    w.merge = m;
    if (m.state === "merged" && m.via === "patch" && !truthy(w.dirty || 0)) {
      localOnly = 0; // every changed file already matches trunk: nothing is lost
      w.local_only_effective = 0;
    }

    const rel: Obj = or(get(repo, "release"), {});
    if (m.state === "merged" && truthy(mergedCommit) && truthy(get(rel, "tag"))) {
      const r = await this.isAncestor(c.main, mergedCommit!, rel.tag);
      w.released = { state: r ? "released" : r === false ? "unreleased" : "unknown", tag: r ? rel.tag : null };
    } else if (m.state === "merged" && get(rel, "mode") !== "none" && !truthy(get(rel, "tag"))) {
      w.released = { state: "no-releases" };
    }

    const dirty = w.dirty || 0;
    if (truthy(dirty) || truthy(w.untracked || 0)) {
      w.cleanup = { safe: false, suggested: false, reason: `${dirty} changed and ${w.untracked || 0} untracked files` };
    } else if (localOnly === null) {
      w.cleanup = { safe: false, suggested: false, reason: "Push state unknown" };
    } else if (localOnly > 0) {
      w.cleanup = {
        safe: false, suggested: false,
        reason: `${localOnly} unpushed commit${localOnly !== 1 ? "s" : ""}`,
      };
    } else {
      const finished = m.state === "merged" || m.state === "closed";
      w.cleanup = {
        safe: true, suggested: finished,
        reason: m.state === "merged" ? "Merged" : "Pushed",
      };
    }
  }

  /**
   * True when every file this branch changed has the same content in trunk.
   *
   * This catches squash merges without GitHub. It is conservative: if trunk
   * changed those files again later, the answer is false, never a false true.
   */
  static async changesInTrunk(p: string, trunk: string): Promise<boolean | null> {
    const [ok, mb] = await git(p, ["merge-base", trunk, "HEAD"]);
    if (!ok) return null;
    const d = await runRaw(["git", "-C", p, "diff", "--name-only", "-z", "--no-renames", mb, "HEAD"],
      { env: GIT_OFFLINE_ENV, timeout: 20, limit: gitLimit });
    if (d.error !== null || d.code !== 0 || !d.stdout.some((b) => b !== 0)) return null;
    // NUL-separated, literal pathspecs: quoted or magic names must not match nothing
    const q = await runRaw(["git", "-C", p, "diff", "--quiet", "--no-renames", trunk, "HEAD",
      "--pathspec-from-file=-", "--pathspec-file-nul"],
    { timeout: 20, input: d.stdout, env: { ...GIT_OFFLINE_ENV, GIT_LITERAL_PATHSPECS: "1" }, limit: gitLimit });
    if (q.error !== null) return null;
    return q.code === 0 ? true : q.code === 1 ? false : null;
  }

  // ---- sessions --------------------------------------------------------------
  /**
   * Refreshes the transcript index of each Claude session whose files changed
   * since they were last read to the end. Newest transcripts go first, so live
   * sessions are current at once; the rest go on in later passes.
   * Returns, for each session whose index is not current, the newest mtime
   * of its transcript files in ms.
   */
  private refreshIndexes(sessions: { id: string; transcript: string | null }[]): Map<string, number> {
    const todo: { id: string; files: string[]; sig: string; newest: number }[] = [];
    for (const { id, transcript } of sessions) {
      if (!transcript?.endsWith(".jsonl")) continue;
      const sub = path.join(transcript.slice(0, -".jsonl".length), "subagents");
      const files = [transcript, ...(isDir(sub) ? listDir(sub).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(sub, n)) : [])];
      let newest = 0;
      const sig = files.map((f) => {
        const st = fs.statSync(f, { throwIfNoEntry: false });
        newest = Math.max(newest, st?.mtimeMs ?? 0);
        return `${f}:${st?.size}:${st?.mtimeMs}`;
      }).join("\n");
      if (this.indexed.get(id) !== sig) todo.push({ id, files, sig, newest });
    }
    todo.sort((a, b) => b.newest - a.newest);
    const budget = { left: this.indexBytesPerPass };
    for (const t of todo) {
      if (budget.left <= 0) break;
      try {
        if (refreshIndex(this.root, t.id, t.files, budget).complete) this.indexed.set(t.id, t.sig);
      } catch {
        // unreadable now: the next pass tries again
      }
    }
    return new Map(todo.filter((t) => this.indexed.get(t.id) !== t.sig).map((t) => [t.id, t.newest]));
  }

  /**
   * The writes of a session's index by worktree, newest write first, and the
   * time of its last log item. `behind`: the newest mtime of its transcript
   * files when the index has not read them to the end; then that time is the
   * last item's when it is newer, so a session that is still being read does
   * not look stuck.
   */
  private indexFacts(id: string, lookup: (p: string) => WorktreeRef | null, wtKey: string, behind: number | undefined):
    { writes: Obj[]; last_item_at: string | null; subagents: number } {
    const st = fs.statSync(indexFile(this.root, id), { throwIfNoEntry: false });
    const key = st ? `${st.size}:${st.mtimeMs}\n${wtKey}` : "";
    let hit = this.writesOf.get(id);
    if (!hit || hit.key !== key) {
      const idx = st ? readIndex(this.root, id) : null;
      const by = new Map<string, { worktree_id: string; count: number; last_at: string }>();
      for (const [p, w] of Object.entries(idx?.writes ?? {})) {
        const wt = lookup(p);
        if (!wt || truthy(wt.is_main)) continue;
        const sum = by.get(wt.id);
        if (!sum) by.set(wt.id, { worktree_id: wt.id, count: w.count, last_at: w.last_at });
        else {
          sum.count += w.count;
          if (w.last_at > sum.last_at) sum.last_at = w.last_at;
        }
      }
      const writes = [...by.values()].sort((a, b) => cmpStr(b.last_at, a.last_at));
      hit = { key, writes, last_item_at: idx?.last_item_at ?? null, subagents: idx?.subagents?.length ?? 0 };
      if (st) this.writesOf.set(id, hit);
    }
    let last = hit.last_item_at;
    if (behind && behind > (last ? Date.parse(last) : 0)) last = new Date(behind).toISOString();
    return { writes: hit.writes, last_item_at: last, subagents: hit.subagents };
  }

  async sessions(worktrees: Obj[], _projects: Obj[]): Promise<Obj[]> {
    const sdir = harnessSessionsDir(this.root);
    const present = worktrees.filter((w) => !w.missing) as (Obj & WorktreeRef)[];
    const wtKey = present.map((w) => `${w.id}\t${w.path}`).sort().join("\n");
    if (this.lookupOf?.key !== wtKey) this.lookupOf = { key: wtKey, fn: worktreeLookup(present) };
    const lookup = this.lookupOf.fn;
    const cutoff = now() - SESSION_KEEP_DAYS * DAY;
    const projRe = new RegExp("^" + escapeRe(path.join(this.root, "projects")) + "/([^/]+)");
    // Dispatched chats: their folders are the truth for state; a session record may lag or be missing.
    const dispatches = new Map<string, DispatchView>();
    const views = listDispatches(this.root); // read once per scan; newest first
    for (const v of views) {
      const at = parseTime(v.last_at);
      if (at !== null && at < cutoff) continue;
      if (v.meta.session_id && !dispatches.has(v.meta.session_id)) dispatches.set(v.meta.session_id, v); // keep the newest
    }
    // elsewhere: the session goes on in a terminal, so its question may have its answer there.
    const dispatchField = (v: DispatchView, elsewhere = false) => ({ id: v.id, running: v.running, failed: v.failed, tokens: v.tokens,
      agent: v.meta.agent, isolated: v.meta.isolated === true, chat_id: v.meta.chat_id ?? null, asks: v.asks && !elsewhere });
    const where = (cwdRaw: string) => {
      const m = projRe.exec(realpath(cwdRaw));
      return { wt: lookup(cwdRaw), project: m ? m[1] : null };
    };
    const files = isDir(sdir) ? listDir(sdir).filter((n) => n.endsWith(".json")).map((n) => path.join(sdir, n)) : [];
    const toIndex: { id: string; transcript: string | null }[] = [];
    const rows = await Promise.all(files.map(async (f): Promise<Obj | null> => {
      let raw: unknown;
      try {
        raw = JSON.parse(readText(f));
      } catch {
        return null;
      }
      const s = readSessionRecord(raw, stem(f));
      if (!s) return null;
      const dv = dispatches.get(s.session_id) ?? null;
      const recLast = parseTime(s.last_activity) ?? mtime(f);
      const dispLast = dv ? parseTime(dv.last_at) : null;
      const last = recLast !== null && dispLast !== null ? Math.max(recLast, dispLast) : recLast ?? dispLast;
      if (last !== null && last < cutoff) return null;
      // held: a terminal ran the chat's session last, so the record has its state. A turn
      // of the chat or Take over here after the record's last event ends that.
      const heldFrom = Math.max(dv?.turns ? dispLast ?? 0 : 0, parseTime(dv?.meta.taken_at) ?? 0);
      const held = dv !== null && !dv.running && s.mode === "interactive" && (recLast ?? 0) >= heldFrom;
      const ended = dv && !held ? null : parseTime(s.ended_at);
      if (!dv && ended !== null && ended < now() - ENDED_KEEP_DAYS * DAY) return null;
      if (s.agent === "claude") toIndex.push({ id: s.session_id, transcript: s.transcript_path ?? dv?.meta.transcript_path ?? null });
      let alive: boolean | null = null;
      if ((!dv || s.mode === "interactive") && s.ended_at === null && s.pid !== null) {
        const pp = await runRaw(["ps", "-o", "lstart=", "-p", String(s.pid)], { timeout: 5, env: process.env, limit: gitLimit });
        const outS = pyStrip(pp.stdout.toString("utf8"));
        if (pp.error === null && pp.code === 0 && outS) { // ps exits 1 with no output for a dead pid; anything else is unknown
          alive = s.pid_started === null || outS === pyStrip(s.pid_started);
        } else if (pp.error === null && pp.code === 1 && !outS) {
          alive = false;
        }
      }
      // terminal: the session runs in a terminal now, so the record has its state.
      const terminal = s.mode === "interactive" && s.ended_at === null && s.pid_started !== null && alive === true;
      let state: string;
      if (dv && !terminal && !held) state = dispatchState(dv);
      else if (ended !== null) state = "ended";
      else if (alive === false) state = "lost";
      else if (alive === null && (last === null || last < now() - 12 * 3600)) state = "lost";
      else state = s.state;
      const { wt, project } = where(s.cwd);
      const id = s.session_id;
      return {
        id, chat_id: dv?.meta.chat_id ?? id, agent: s.agent, mode: dv && !terminal && !held ? "dispatched" : s.mode, goal: s.goal,
        state, cwd: s.cwd, project,
        worktree_id: wt ? wt.id : null,
        started_at: s.started_at, last_activity: iso(last), ended_at: s.ended_at,
        end_reason: s.end_reason, notification: s.notification,
        first_prompt: s.first_prompt, last_prompt: s.last_prompt,
        title: s.title, last_message: s.last_message, summary: summaryOf(this.root, String(id)),
        compactions: s.compactions, turns: s.turns, turn_started: s.turn_started,
        resume: s.resume_command, dispatch: dv ? dispatchField(dv, terminal || held) : null,
        ...(terminal ? { terminal: { pid: s.pid } } : {}),
      };
    }));
    const behind = this.refreshIndexes(toIndex);
    const out = rows.filter((r): r is Obj => r !== null);
    // A dispatch no record names (yet): show it from its folder alone.
    const named = new Set(out.map((r) => r.id));
    for (const v of views) {
      const at = parseTime(v.last_at);
      if (at !== null && at < cutoff) continue;
      const id = v.meta.session_id ?? v.id;
      if (named.has(id)) continue;
      const { wt, project } = where(v.meta.cwd);
      out.push({
        id, chat_id: v.meta.chat_id ?? id, agent: v.meta.agent, mode: "dispatched", goal: v.meta.goal ?? null,
        state: dispatchState(v), cwd: v.meta.cwd, project,
        worktree_id: wt ? wt.id : null,
        started_at: v.meta.created_at, last_activity: v.last_at, ended_at: null,
        end_reason: null, notification: null,
        first_prompt: null, last_prompt: null,
        title: null, last_message: null, summary: summaryOf(this.root, String(id)),
        compactions: 0, turns: 0, turn_started: null,
        resume: null, dispatch: dispatchField(v),
      });
    }
    // writes, last_item_at, and the subagent count: from the session's transcript index (Claude sessions only; others have none)
    for (const r of out) Object.assign(r, this.indexFacts(String(r.id), lookup, wtKey, behind.get(r.id)));
    const order: Record<string, number> = { "needs-you": 0, waiting: 1, working: 2, idle: 3, lost: 4, ended: 5 };
    const key = (s: Obj) => [order[s.state] ?? 9, -(parseTime(s.last_activity) ?? now())];
    out.sort((a, b) => cmpTuple(key(a), key(b)));
    return out;
  }

  /**
   * The one list of chats, newest activity first: the stored ones, and one
   * derived from each session row that no stored chat has (a terminal session
   * the user did not act on yet). state: the most urgent of its sessions'
   * states. terminal: the session that runs in a terminal now, or null.
   * resume: the command that continues the newest session in a terminal.
   * archived: the user archived the chat, with no new turn since.
   * snoozed_until: see queue-state.ts. origin: "app" when a dispatch of this center ran the chat.
   * worktrees: the worktrees its sessions wrote to, newest write first.
   * last_item_at: the newest log item of its sessions.
   * working_item_at: by dispatch id, the newest log item of each session that works now, or the start of
   * its turn when that is newer; no entry for one without a log time (Codex, or not indexed yet).
   * Stored chats are not cut off by age, as session rows are.
   */
  chats(sessions: Obj[] = []): Obj[] {
    const byChat = new Map<string, DispatchView[]>();
    for (const v of listDispatches(this.root)) {
      if (v.meta.chat_id) byChat.set(v.meta.chat_id, [...(byChat.get(v.meta.chat_id) ?? []), v]);
    }
    const rowsOf = new Map<string, Obj[]>();
    for (const r of sessions) rowsOf.set(r.chat_id, [...(rowsOf.get(r.chat_id) ?? []), r]);
    const terminalOf = (rows: Obj[]) => {
      const t = rows.find((r) => r.terminal);
      return t ? { session_id: t.id, agent: t.agent, pid: get(t.terminal, "pid"), resume: t.resume ?? null } : null;
    };
    const stateOf = (v: DispatchView, rows: Obj[]): string => {
      if (v.running) return "working";
      const row = rows.find((r) => get(r.dispatch, "id") === v.id);
      if (row?.mode === "interactive") return row.state;
      return v.stale ? "lost" : dispatchState(v);
    };
    const URGENT = ["working", "lost", "needs-you", "waiting", "idle", "ended"];
    const written = (rows: Obj[], views: DispatchView[]) => {
      const worktrees = writtenWorktrees(rows);
      const lasts = rows.map((r) => r.last_item_at).filter(Boolean).sort();
      // Only the sessions that work now, each under its dispatch: an older session's log time says nothing about them.
      // Never before the turn's start: a session that was quiet for long is not stuck as its new turn begins.
      const working_item_at = Object.fromEntries(rows.flatMap((r) => {
        if (r.state !== "working" || !r.dispatch || !r.last_item_at) return [];
        const view = views.find((v) => v.id === r.dispatch.id && v.running);
        const times = [r.last_item_at, r.turn_started, view?.turn_at].filter((t) => parseTime(t) !== null);
        return [[r.dispatch.id, times.sort((a, b) => parseTime(b)! - parseTime(a)!)[0]]];
      }));
      return { worktrees, last_item_at: lasts.length ? lasts[lasts.length - 1] : null, working_item_at };
    };
    const stored = listChats(this.root).map((m) => {
      const views = byChat.get(m.chat_id) ?? [];
      const rows = rowsOf.get(m.chat_id) ?? [];
      const lasts = [...views.map((v) => v.last_at), ...rows.map((r) => r.last_activity)].filter(Boolean).sort();
      const last_at = lasts.length ? lasts[lasts.length - 1] : m.created_at;
      const states = views.map((v) => stateOf(v, rows));
      const state = URGENT.find((s) => states.includes(s)) ?? "waiting";
      const terminal = terminalOf(rows);
      // The newest session: the one the chat continues, and the one a terminal resumes.
      const newest = views[0];
      const rec = newest?.meta.session_id ? readRecord(this.root, newest.meta.session_id) : null;
      const resume = terminal ? terminal.resume : newest ? resumeCommand(newest.meta, rec) : null;
      const agents = [...new Set(views.slice().reverse().map((v) => v.meta.agent))];
      const hadTurn = turnAfter(views.map((v) => v.last_end_at), rows);
      // title: the one to show (displayTitle). turns and auto_title_turns: for the titler (chat-title.ts).
      return { id: m.chat_id, project: m.project, title: displayTitle(m), created_at: m.created_at, last_at, state,
        goals: attachedGoals(m).map((t) => t.goal), agents,
        auto_title: m.auto_title ?? null, title_source: m.title_source === "user" ? "user" : "auto",
        turns: views.reduce((n, v) => n + v.turns, 0), auto_title_turns: m.auto_title_turns ?? null,
        archived: archivedNow(parseTime(m.archived_at), hadTurn),
        snoozed_until: snoozedUntil(m, hadTurn, now()),
        origin: views.length ? "app" : "terminal", resume, terminal, ...written(rows, views) };
    });
    const known = new Set(stored.map((c) => c.id));
    const derived = [...rowsOf].filter(([id]) => !known.has(id)).map(([id, rows]) => {
      const r = rows[0];
      return { id, project: r.project, title: recordTitle(r as Parameters<typeof recordTitle>[0]),
        created_at: r.started_at ?? r.last_activity, last_at: r.last_activity ?? r.started_at, state: r.state,
        goals: r.goal && r.project === r.goal.split("/")[0] ? [r.goal] : [], agents: [r.agent],
        auto_title: null, title_source: "auto", turns: 0, auto_title_turns: null,
        archived: false, snoozed_until: null, origin: "terminal", resume: r.resume, terminal: terminalOf(rows), ...written(rows, byChat.get(id) ?? []) };
    });
    return [...stored, ...derived].sort((a, b) => cmpStr(b.last_at ?? "", a.last_at ?? ""));
  }

  // ---- goals -------------------------------------------------------------------
  /** chats: from chats(); their attached goals pick which sessions' writes go in session_worktrees. */
  goals(projects: Obj[], worktrees: Obj[], sessions: Obj[], chats: Obj[] = []): Obj[] {
    // A goal's sessions for its session_worktrees: those of the chats it is attached to now. A session
    // started for a goal has an attach event from its start; a record's own goal stays after a detach.
    const goalChats = new Map<string, Set<string>>();
    for (const c of chats) for (const g of c.goals ?? []) goalChats.set(g, (goalChats.get(g) ?? new Set()).add(c.id));
    const byPath = new Map<string, Obj>();
    for (const w of worktrees) byPath.set(realpath(w.path), w);
    const byBranch = new Map<string, Obj>();
    for (const w of worktrees) if (truthy(w.branch)) byBranch.set(JSON.stringify([w.project, w.repo, w.branch]), w);
    const claimed = new Set<string>();
    const out: Obj[] = [];
    // A bare Linear id in a project with no tracker uses the center's Linear
    // workspace, when every project that names one names the same one.
    const workspaces = new Set(projects.map((p) => linearWorkspace(p.tracker)).filter(Boolean));
    const fallbackLinear = workspaces.size === 1 ? [...workspaces][0] : null;
    for (const pr of projects) {
      for (const f of globSuffix(path.join(pr.dir, "goals"), ".md")) {
        let text: string;
        try {
          text = readText(f);
        } catch {
          continue;
        }
        const fm = parseFrontmatter(text);
        const raw = or(get(fm, "status"), "active");
        const st = normalizeStatus(raw);
        // Every listed worktree that is on this machine, in the listed order.
        // A goal file with no list falls back to its repo: and branch: keys.
        const wtKeys = goalWorktrees(fm);
        const wts: Obj[] = [];
        const missing: string[] = [];
        for (const k of wtKeys) {
          const w = byPath.get(realpath(path.isAbsolute(k) ? k : path.join(pr.dir, k)));
          if (!w) missing.push(k);
          else if (!truthy(w.is_main) && !wts.includes(w)) wts.push(w);
        }
        if (!wtKeys.length && truthy(get(fm, "repo")) && fm.branch !== undefined && fm.branch !== null && fm.branch !== "none") {
          const w = byBranch.get(JSON.stringify([pr.slug, fm.repo, fm.branch]));
          if (w && !truthy(w.is_main)) wts.push(w);
        }
        for (const w of wts) claimed.add(w.id);
        const ids = new Set(wts.map((w) => w.id));
        const tid = `${pr.slug}/${stem(f)}`;
        const ss = sessions.filter((s) => ids.has(s.worktree_id));
        const times = [parseTime(get(fm, "updated")), mtime(f)];
        for (const w of wts) times.push(parseTime(w.last_activity));
        for (const s of ss) times.push(parseTime(s.last_activity));
        const valid = times.filter((t): t is number => t !== null);
        const last = valid.length ? Math.max(...valid) : null;
        const t: Obj = {
          id: tid, project: pr.slug, goal: stem(f),
          title: goalTitle(text, stem(f)),
          next_step: firstParagraph(section(text, "Next steps")),
          current_state: firstParagraph(section(text, "Current state")),
          status_raw: pyStr(raw), status: st,
          repo: get(fm, "repo"), branch: get(fm, "branch"), ticket: get(fm, "ticket"),
          ticket_links: ticketLinks(get(fm, "ticket"), pr.tracker, fallbackLinear),
          worktree_keys: wtKeys, worktree_ids: wts.map((w) => w.id),
          updated: get(fm, "updated"), last_activity: iso(last),
          sessions: ss.map((s) => s.id),
          session_worktrees: writtenWorktrees(sessions.filter((s) => goalChats.get(tid)?.has(s.chat_id)))
            .filter((id) => !ids.has(id)),
          goal_path: f, goal_rel: `projects/${pr.slug}/goals/${path.basename(f)}`,
          summary: goalSummary(this.root, pr.slug, stem(f)),
        };
        [t.bucket, t.reasons] = this.classify(t, pr, wts, missing, ss);
        out.push(t);
      }
    }
    // worktrees that no goal file claims need cleanup, too
    for (const w of worktrees) {
      if (truthy(w.is_main) || claimed.has(w.id)) continue;
      const reasons: Reason[] = [];
      if (w.missing) reasons.push({ code: "worktree-missing-dir", text: "Folder is missing" });
      else reasons.push({ code: "no-goal", text: "No goal" });
      out.push({
        id: `${w.project}/~${w.repo}/${w.name}`, project: w.project, goal: null,
        kind: "orphan-worktree", title: `${w.repo}/${w.name}`,
        status: "none", status_raw: "", bucket: "dangling", reasons,
        repo: w.repo, branch: get(w, "branch"), worktree_ids: [w.id], session_worktrees: [],
        last_activity: get(w, "last_activity"), sessions: [], summary: null,
      });
    }
    const order: Record<string, number> = { dangling: 0, inflight: 1, paused: 2, archived: 3 };
    const key = (t: Obj) => [order[t.bucket], -(parseTime(get(t, "last_activity")) ?? 0)];
    out.sort((a, b) => cmpTuple(key(a), key(b)));
    return out;
  }

  /** wts: the goal's worktrees on this machine; missing: listed keys that match none. */
  classify(t: Obj, project: Obj, wts: Obj[], missing: string[], ss: Obj[]): [string, Reason[]] {
    const st: string = t.status;
    const reasons: Reason[] = [];
    const r = (code: string, text: string) => reasons.push({ code, text });
    let base: string;
    if (ARCHIVED.has(project.status) || ARCHIVED.has(st)) {
      base = "archived";
    } else if (PAUSED.has(st)) {
      base = "paused";
    } else {
      base = "inflight";
      if (!INFLIGHT.has(st)) {
        r("unknown-status", `Unknown status "${t.status_raw}"`);
      }
    }
    // With several worktrees, a reason about one of them names it.
    const named = (w: Obj, text: string) => wts.length > 1 ? `${w.repo}/${w.name}: ${text}` : text;
    if (base === "archived") {
      for (const w of wts) {
        if (w.missing) continue;
        const cl: Obj = or(get(w, "cleanup"), {});
        if (truthy(get(cl, "safe"))) r("done-worktree", named(w, "Worktree still on disk"));
        else r("done-unsaved", named(w, `Worktree has work not on the remote: ${pyStr(get(cl, "reason"))}`));
      }
      return [base, reasons];
    }
    for (const k of missing) r("worktree-missing", `Worktree ${k} not found`);
    // Merged but not done only when every worktree is merged: the others still hold work.
    const allMerged = wts.length > 0 && wts.every((w) => get(get(w, "merge"), "state") === "merged");
    for (const w of wts) {
      const merge: Obj = or(get(w, "merge"), {});
      const pr: Obj = or(get(w, "pr"), {});
      if (allMerged) {
        r("merged-not-done", named(w, `${pyStr(get(merge, "label"))}` + (truthy(pr) ? ` (PR #${pyStr(get(pr, "number"))})` : "")));
      } else if (get(merge, "state") === "closed") {
        r("pr-closed", named(w, `PR #${pyStr(get(pr, "number"))} closed without merging`));
      }
    }
    for (const s of ss) {
      if (s.state === "lost" && !s.archived) r("session-lost", `Session ${pySlice(pyStr(s.id), 8)} stopped without saving`);
    }
    const last = parseTime(get(t, "last_activity"));
    if (base === "inflight" && last !== null && last < now() - STALE_DAYS * DAY) {
      const days = Math.floor((now() - last) / DAY);
      r("stale", `No activity for ${days} days`);
    }
    if (reasons.some((x) => x.code !== "unknown-status")) return ["dangling", reasons];
    return [base, reasons];
  }

  /** Per project: its clones on disk, their size, and what looks unused. */
  projectReports(projects: Obj[], worktrees: Obj[], goals: Obj[]): Obj[] {
    const out: Obj[] = [];
    for (const pr of projects) {
      const code = path.join(pr.dir, "code");
      const manifest = new Set<string>(pr.repos.map((r: Obj) => r.name));
      const reference = new Set<string>(pr.repos.filter((r: Obj) => pyStr(or(get(r, "role"), "")).toLowerCase() === "reference")
        .map((r: Obj) => r.name));
      const names = isDir(code) ? sortedStrs(subdirs(code)) : [];
      const finished = ARCHIVED.has(pr.status);
      const clones: Obj[] = [];
      for (const name of names) {
        const d = path.join(code, name);
        const wts = worktrees.filter((w) => w.project === pr.slug && w.repo === name && !w.is_main);
        const openGoals = goals.filter((t) => t.project === pr.slug && get(t, "repo") === name
          && truthy(get(t, "goal")) && !ARCHIVED.has(t.status)).map((t) => t.id);
        const acts = [...wts.map((w) => parseTime(get(w, "last_activity"))), mtime(path.join(d, "main", ".git", "index"))]
          .filter((t): t is number => t !== null);
        const last = acts.length ? Math.max(...acts) : null;
        const flags: Reason[] = [];
        if (finished) flags.push({ code: "finished-project", text: "Project is finished; its code is still on disk" });
        else if (!manifest.has(name)) flags.push({ code: "not-in-manifest", text: "Not listed in PROJECT.md" });
        else if (!wts.length && !openGoals.length && !reference.has(name)) { // role: reference is kept on purpose
          flags.push({ code: "unused", text: "No worktree or open goal uses this repo" });
        }
        clones.push({
          repo: name, in_manifest: manifest.has(name), cloned: exists(path.join(d, "main", ".git")),
          worktrees: wts.length, open_goals: openGoals.length, size_kb: get(this.net.du, d),
          last_activity: iso(last), flags,
        });
      }
      const sizes = clones.map((c) => c.size_kb);
      const pflags: Reason[] = [];
      if (finished && clones.length) pflags.push({ code: "code-on-finished", text: "Finished, but code/ is still on disk" });
      if (finished && !pr.has_outcome) pflags.push({ code: "no-outcome", text: "Finished, but the Outcome section is empty" });
      const { dir: _dir, ...rest } = pr;
      const goalCounts: Obj = {};
      for (const b of BUCKETS) goalCounts[b] = goals.filter((t) => t.project === pr.slug && t.bucket === b).length;
      out.push({
        ...rest, clones, flags: pflags,
        size_kb: sizes.length && !sizes.includes(null) ? sizes.reduce((a, b) => a + b, 0) : null,
        goals: goalCounts,
        summary: projectSummary(this.root, pr.slug),
      });
    }
    return out;
  }

  attachGoals(worktrees: Obj[], goals: Obj[]): void {
    const byWt = new Map<string, Obj>();
    for (const t of goals) if (truthy(get(t, "goal"))) for (const id of t.worktree_ids) byWt.set(id, t);
    for (const w of worktrees) {
      const t = byWt.get(w.id);
      w.goal_id = t ? t.id : null;
      w.goal_status = t ? t.status : null;
      if (t && t.bucket === "archived" && truthy(get(w.cleanup, "safe"))) {
        w.cleanup.suggested = true;
        w.cleanup.reason = "Goal finished";
      }
    }
  }
}

function afterSlash(ref: string): string {
  const i = ref.indexOf("/");
  return i >= 0 ? ref.slice(i + 1) : ref;
}

/** Compare tuples the way Python compares them: element by element. */
export function cmpTuple(a: unknown[], b: unknown[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (typeof x === "boolean" || typeof y === "boolean") return Number(x) - Number(y);
    if (typeof x === "number" && typeof y === "number") return x < y ? -1 : 1;
    return cmpStr(String(x), String(y));
  }
  return a.length - b.length;
}

/** The page's view of a session summary: the two lines, whether the agent asks, when, and the last error. */
function summaryOf(root: string, id: string): Obj | null {
  const s = readSummary(root, id);
  if (!s || (!s.doing && !s.needs_you && !s.error)) return null;
  return { doing: s.doing ?? null, needs_you: s.needs_you ?? null, asks: s.asks ?? null, at: s.at ?? null, error: s.error ?? null };
}
