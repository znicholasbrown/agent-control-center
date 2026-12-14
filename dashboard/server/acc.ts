// bin/acc: one entry point for the control-center commands.
//
//   node dashboard/server/acc.ts <root> <command> [args]
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { statusMain } from "./cli.ts";
import { Center } from "./scan.ts";

export interface AccCommand {
  name: string;
  summary: string;
  run(args: string[], root: string): Promise<number>;
}

/** Runs a script under the center with inherited stdio and returns its exit code. */
export function runScript(root: string, rel: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(path.join(root, rel), args, { stdio: "inherit" });
    child.on("error", (e) => {
      process.stderr.write(`acc: cannot run ${rel}: ${e.message}\n`);
      resolve(127);
    });
    child.on("close", (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
}

const script = (rel: string) => (args: string[], root: string) => runScript(root, rel, args);

const WT_SCRIPTS: Record<string, string> = { new: "bin/wt-new", ls: "bin/wt-ls", prune: "bin/wt-prune" };

async function sessionsMain(args: string[], root: string): Promise<number> {
  const usage = "usage: acc sessions [--json] [--all]";
  const bad = args.filter((a) => a !== "--json" && a !== "--all");
  if (bad.length) {
    process.stderr.write(`${usage}\n`);
    return 2;
  }
  const all = args.includes("--all");
  const rows = (await new Center(root).sessions([], [])).filter((s) => all || s.state !== "ended");
  let text: string;
  if (args.includes("--json")) {
    text = JSON.stringify(rows, null, 1) + "\n";
  } else {
    text = rows.map((s) => {
      const where = s.task || (path.relative(root, s.cwd) || ".");
      return [s.state.padEnd(9), String(s.agent).padEnd(7), String(s.id).slice(0, 8), where, s.resume ?? ""]
        .join("  ").trimEnd() + "\n";
    }).join("");
  }
  await new Promise<void>((resolve) => process.stdout.write(text, () => resolve()));
  return 0;
}

export const COMMANDS: AccCommand[] = [
  { name: "help", summary: "List the commands", run: async (_a, _r) => { process.stdout.write(helpText()); return 0; } },
  { name: "status", summary: "Show every task, worktree, session, and release", run: (a, r) => statusMain(["--root", r, ...a]) },
  { name: "sessions", summary: "List agent sessions that have not ended (--all, --json)", run: sessionsMain },
  { name: "dashboard", summary: "Start, stop, or inspect the status page", run: script("bin/dashboard") },
  {
    name: "wt",
    summary: "Manage worktrees: wt new|ls|prune",
    run: async (args, root) => {
      const rel = WT_SCRIPTS[args[0] ?? ""];
      if (!rel) {
        process.stderr.write("usage: acc wt new|ls|prune [args]\n");
        return 2;
      }
      return runScript(root, rel, args.slice(1));
    },
  },
  { name: "sync", summary: "Pull or push the control-center docs: sync pull|push", run: script("bin/sync.sh") },
  { name: "link", summary: "Wire this center into the agent CLIs", run: script("bin/link.sh") },
  { name: "bootstrap", summary: "Set up a new control center", run: script("bin/bootstrap.sh") },
  { name: "branch-status", summary: "Report whether a task branch has merged", run: script("bin/branch-status") },
  { name: "icons", summary: "Manage custom project icons", run: script("bin/icons") },
];

export function helpText(): string {
  const w = Math.max(...COMMANDS.map((c) => c.name.length));
  return "usage: acc <command> [args]\n\ncommands:\n"
    + COMMANDS.map((c) => `  ${c.name.padEnd(w)}  ${c.summary}\n`).join("");
}

export async function main(argv: string[], root: string): Promise<number> {
  if (argv.length === 0) {
    process.stdout.write(helpText());
    return 0;
  }
  const cmd = COMMANDS.find((c) => c.name === argv[0]);
  if (!cmd) {
    process.stderr.write(`acc: unknown command '${argv[0]}'\n${helpText()}`);
    return 2;
  }
  return cmd.run(argv.slice(1), root);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, ...rest] = process.argv.slice(2);
  main(rest, root).then((code) => process.exit(code), (e) => {
    console.error(e?.stack || String(e));
    process.exit(1);
  });
}
