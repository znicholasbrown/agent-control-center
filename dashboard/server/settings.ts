// The center's settings file, .state/settings.json. Each writer changes its own
// key and keeps the others.
import fs from "node:fs";
import path from "node:path";
import type { SnoozeRule } from "../web-src/src/lib/queue.ts";
import type { Obj } from "./util.ts";
import { parseTime, readText } from "./util.ts";

const settingsFile = (root: string) => path.join(root, ".state", "settings.json");

export function readSettings(root: string): Obj {
  try {
    const s = JSON.parse(readText(settingsFile(root)));
    return s && typeof s === "object" && !Array.isArray(s) ? s : {};
  } catch {
    return {};
  }
}

export function writeSettings(root: string, settings: Obj): void {
  const f = settingsFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n");
  fs.renameSync(tmp, f);
}

/** The value as a snooze choice, or null when it does not have that shape. */
function asSnoozeRule(v: any): SnoozeRule | null {
  if (v === "1h" || v === "3h" || v === "1d" || v === "mon10") return v;
  return typeof v?.at === "string" && parseTime(v.at) !== null ? { at: v.at } : null;
}

/** The Queue page's last snooze choice (queue.snooze_rule). */
export function snoozeRule(root: string): SnoozeRule | null {
  return asSnoozeRule(readSettings(root).queue?.snooze_rule);
}

/** False, with nothing written, when the value is not a snooze choice. */
export function setSnoozeRule(root: string, value: unknown): boolean {
  const rule = asSnoozeRule(value);
  if (rule === null) return false;
  const s = readSettings(root);
  s.queue = { ...(s.queue ?? {}), snooze_rule: rule };
  writeSettings(root, s);
  return true;
}
