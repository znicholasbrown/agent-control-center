// bin/status: one view of every goal, worktree, session, and release.
//
//   node dashboard/server/cli.ts [--root DIR] [--project SLUG] [--json] [--no-network] [--archived]
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Obj } from "./util.ts";
import { Center } from "./scan.ts";
import { asciiJson, pyLjust, pySlice, pyStr, truthy } from "./util.ts";

const LABEL: Record<string, string> = { inflight: "Active", paused: "Paused", dangling: "Needs cleanup", archived: "Finished" };

export function renderText(snap: Obj, showArchived = false): string {
  const out: string[] = [];
  const c = snap.counts;
  out.push(`${snap.center.name}: ${c.inflight} active, ${c.paused} paused, `
    + `${c.dangling} need cleanup, ${c.archived} finished; `
    + `${c.live_sessions} live sessions (${c.waiting_sessions} waiting on you); `
    + `${c.removable} worktrees ready to remove`);
  const wts = new Map<string, Obj>(snap.worktrees.map((w: Obj) => [w.id, w]));
  for (const b of ["dangling", "inflight", "paused", ...(showArchived ? ["archived"] : [])]) {
    const ts = snap.goals.filter((t: Obj) => t.bucket === b);
    if (!ts.length) continue;
    out.push(`\n${LABEL[b].toUpperCase()} (${ts.length})`);
    for (const t of ts) {
      const bits = (t.worktree_ids ?? []).map((id: string) => wts.get(id)?.merge?.label);
      out.push(`  ${pyLjust(t.id, 52)} ${bits.filter((x) => truthy(x)).join(" · ")}`);
      for (const r of t.reasons ?? []) out.push(`      - ${r.text}`);
    }
  }
  const sess = snap.harness_sessions.filter((s: Obj) => s.state !== "ended" && !s.archived);
  if (sess.length) {
    out.push(`\nSESSIONS (${sess.length})`);
    for (const s of sess) {
      const where = truthy(s.worktree_id) ? s.worktree_id : truthy(s.project) ? s.project : s.cwd;
      out.push(`  ${pyLjust(s.state, 10)} ${pySlice(pyStr(s.id), 8)}  ${pyStr(where)}`);
    }
  }
  const rm = snap.worktrees.filter((w: Obj) => truthy(w.cleanup?.suggested));
  if (rm.length) {
    out.push(`\nREADY TO REMOVE (${rm.length})`);
    for (const w of rm) out.push(`  ${pyLjust(w.id, 52)} ${w.cleanup.reason}`);
  }
  const errs = [...snap.errors, ...(snap.network.errors || [])];
  if (errs.length) {
    out.push("\nCOULD NOT READ");
    for (const e of errs) out.push(`  ${e}`);
  }
  if (!snap.network.at) out.push("\n(no network data: PR, merge-by-PR, and release states are unknown)");
  return out.join("\n");
}

export function defaultRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

const STATUS_ARGS = "[-h] [--root ROOT] [--project PROJECT] [--json] [--no-network] [--archived]";

/** A small argparse: --flag, --opt value, and --opt=value. Exits 2 on a bad argument. */
export function parseArgs(argv: string[], flags: string[], opts: string[], usage: string): Obj {
  const a: Obj = {};
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let val: string | undefined;
    if (arg === "-h" || arg === "--help") {
      console.log(usage);
      process.exit(0);
    }
    const eq = arg.indexOf("=");
    if (arg.startsWith("--") && eq > 0) {
      val = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const name = arg.replace(/^--/, "").replace(/-/g, "_");
    if (flags.includes(arg) && val === undefined) {
      a[name] = true;
    } else if (opts.includes(arg)) {
      if (val === undefined) {
        if (i + 1 >= argv.length) fail(usage, `argument ${arg}: expected one argument`);
        val = argv[++i];
      }
      a[name] = val;
    } else {
      fail(usage, `unrecognized arguments: ${argv[i]}`);
    }
  }
  return a;
}

// The program name in an error line is the one the usage line shows, such as
// "acc status" when acc runs this command.
function fail(usage: string, msg: string): never {
  const prog = usage.replace(/^usage: /, "").split(" [")[0] || path.basename(process.argv[1] ?? "cli.ts");
  process.stderr.write(`${usage}\n${prog}: error: ${msg}\n`);
  process.exit(2);
}

export async function statusMain(argv: string[], prog = "cli.ts"): Promise<number> {
  const a = parseArgs(argv, ["--json", "--no-network", "--archived"], ["--root", "--project"], `usage: ${prog} ${STATUS_ARGS}`);
  const center = new Center(a.root || process.env.CC_ROOT || defaultRoot());
  const project: string | null = a.project || null;
  if (!a.no_network) await center.networkRefresh(center.projects().filter((p) => !project || p.slug === project));
  const snap = await center.scan(project);
  const text = a.json ? asciiJson(JSON.stringify(snap, null, 1)) + "\n" : renderText(snap, !!a.archived) + "\n";
  // Wait for the write to finish: process.exit() right after a large write to
  // a pipe drops the rest of the output.
  await new Promise<void>((resolve) => process.stdout.write(text, () => resolve()));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  statusMain(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(e?.stack || String(e));
    process.exit(1);
  });
}
