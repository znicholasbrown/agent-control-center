// Create a task from the status page: bin/task-new writes the handoff (the
// same script agents and bin/wt-new use), then bin/sync.sh push pushes the
// docs. No worktree: that comes when someone starts to edit code. A failed
// push is reported; the next agent session pushes the docs when it ends.
import path from "node:path";
import type { Center } from "./scan.ts";
import type { Progress } from "./actions.ts";
import { ValueError, isFile, netLimit, run } from "./util.ts";

// The task id rule of the status page (TASK_ID in http.ts), without a slash.
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PROJECT = /^[a-z0-9][a-z0-9._-]*$/;

export interface NewTask { project: string; slug: string; name: string; goal: string; ticket: string }
export interface CreatedTask { id: string; pushed: boolean; push_error: string | null }

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Check the form. Throws ValueError with a message for the dialog. */
export function validate(center: Center, body: any): NewTask {
  const t: NewTask = {
    project: text(body?.project), slug: text(body?.slug).trim(), name: text(body?.name).trim(),
    goal: text(body?.goal).trim(), ticket: text(body?.ticket).trim(),
  };
  if (!PROJECT.test(t.project) || !isFile(path.join(center.root, "projects", t.project, "PROJECT.md"))) {
    throw new ValueError(`No project ${t.project || "chosen"}`);
  }
  if (!t.name) throw new ValueError("Enter a task name");
  if (!SLUG.test(t.slug)) {
    throw new ValueError("The file name must be letters, digits, '.', '_', or '-', and start with a letter or digit");
  }
  if (/[\r\n]/.test(t.ticket)) throw new ValueError("The ticket must be one line");
  if (isFile(path.join(center.root, "projects", t.project, "goals", `${t.slug}.md`))) {
    throw new ValueError(`A task named ${t.slug} already exists in ${t.project}`);
  }
  return t;
}

export async function createTask(center: Center, body: any, progress: Progress): Promise<CreatedTask> {
  const t = validate(center, body);
  progress("write", "running");
  const args = [path.join(center.root, "bin", "goal-new"), t.slug, "--project", t.project, "--title", t.name];
  if (t.goal) args.push("--description", t.goal);
  if (t.ticket) args.push("--ticket", t.ticket);
  const [wrote, out] = await run(args, { timeout: 30, cwd: center.root });
  if (!wrote) {
    const line = out.trim().split("\n").pop() ?? "";
    progress("write", "blocked", [line]);
    throw new Error(line.replace(/^error: /, "") || "Could not write the handoff");
  }
  progress("write", "done");

  progress("push", "running");
  const [pushed, pushOut] = await run([path.join(center.root, "bin", "sync.sh"), "push"], { timeout: 120, limit: netLimit, cwd: center.root });
  progress("push", pushed ? "done" : "blocked", pushed ? undefined : [pushOut.split("\n").slice(-2).join(" ")]);
  return { id: `${t.project}/${t.slug}`, pushed, push_error: pushed ? null : pushOut };
}
