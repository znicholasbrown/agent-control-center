// The two session folders under .state/, and the move from their old names.
// A harness session is the agent CLI's own session: the hooks keep one record
// for each in .state/harness-sessions/<id>.json. A session is what the user
// works with: .state/sessions/<id>/meta.json (chat.ts), once it is stored.
import fs from "node:fs";
import path from "node:path";

export const harnessSessionsDir = (root: string) => path.join(root, ".state", "harness-sessions");
export const sessionsDir = (root: string) => path.join(root, ".state", "sessions");

const stat = (p: string) => fs.lstatSync(p, { throwIfNoEntry: false });

/** Runs fn. A file that is gone is no error: another process moved it first. */
function ifThere(fn: () => void): void {
  try {
    fn();
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
}

/**
 * Before the names changed, .state/sessions/<id>.json was a hook record and
 * .state/chat/<id>/ a stored session. Move both. Records are files and stored
 * sessions are folders, so the two uses of .state/sessions/ never collide.
 * A second run finds nothing to do, and two runs at once are safe.
 * .state/chat stays as a link to the new folder: a turn or a status page that
 * started before the update still reads and writes there.
 */
export function migrateStateDirs(root: string): void {
  const sessions = sessionsDir(root);
  const records = harnessSessionsDir(root);
  const old = path.join(root, ".state", "chat");
  if (stat(sessions)?.isDirectory()) {
    for (const n of fs.readdirSync(sessions)) {
      if (!n.endsWith(".json")) continue;
      const from = path.join(sessions, n);
      const to = path.join(records, n);
      ifThere(() => {
        if (!fs.lstatSync(from).isFile()) return;
        fs.mkdirSync(records, { recursive: true });
        // Both exist when an old hook wrote during the move: the newer one is right.
        const there = stat(to);
        if (there && there.mtimeMs >= fs.lstatSync(from).mtimeMs) fs.rmSync(from, { force: true });
        else fs.renameSync(from, to);
      });
    }
  }
  if (!stat(old)?.isDirectory()) return; // none, or the link
  fs.mkdirSync(sessions, { recursive: true });
  ifThere(() => {
    for (const n of fs.readdirSync(old)) {
      const from = path.join(old, n);
      const to = path.join(sessions, n);
      if (n === "migrate.guard") fs.rmSync(from, { force: true });
      else if (!stat(to)) ifThere(() => fs.renameSync(from, to));
    }
    try {
      fs.rmdirSync(old);
      fs.symlinkSync("sessions", old);
    } catch (e: any) {
      // Not empty: a file stays for the user to look at. EEXIST: another process made the link.
      if (e.code !== "ENOTEMPTY" && e.code !== "EEXIST") throw e;
    }
  });
}
