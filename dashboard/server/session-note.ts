// The note about the other sessions in the same chat that the runner puts before
// a dispatched message, so that each agent knows what the others did.
import type { DispatchView } from "./dispatch.ts";
import type { ChatEvent } from "./chat.ts";
import type { ChatItem } from "./dispatch-types.ts";

const HEAD = "Other sessions in this chat:";
const TAIL = "Read a log when you need the detail. Before you edit files that a running session may also edit,"
  + " wait for it with `acc dispatch --wait-idle <dispatch_id>`, or propose your changes in a stacked worktree"
  + " (`wt-new`).";

const CHANGES_HEAD = "Goal changes since your last message:";

const agentName = (agent: string) => agent.charAt(0).toUpperCase() + agent.slice(1);

/**
 * The note for the next turn of self, or null when no other session qualifies,
 * no goal changed, or self is isolated. others are the chat's other dispatches;
 * attachments are the chat's attach and detach events after self's last user
 * item, with the goal file path filled in for attach events. A session qualifies when it ran turns after self's last
 * user item (all its turns, when self has none yet), ended a turn after that
 * item, or runs a turn now. The ended count is left out when there are new
 * turns, because new turns imply it.
 * Item times have one-second precision, so a turn in the same second as self's
 * last message counts as new: an extra line costs less than a missed one.
 */
export function sessionNote(
  self: DispatchView, others: DispatchView[], items: (id: string) => ChatItem[], logPath: (id: string) => string,
  attachments: (ChatEvent & { goalFile?: string })[],
): string | null {
  if (self.meta.isolated) return null;
  const mine = items(self.id).filter((i) => i.type === "user");
  const since = mine.length ? mine[mine.length - 1].at : null;
  const lines: string[] = [];
  const sorted = [...others]
    .sort((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0));
  for (const o of sorted) {
    const theirs = items(o.id);
    const n = theirs.filter((i) => i.type === "user" && (since === null || i.at >= since)).length;
    const k = since === null ? 0
      : theirs.filter((i) => (i.type === "turn_end" || i.type === "stopped") && i.at >= since).length;
    if (n === 0 && k === 0 && !o.running) continue;
    const parts: string[] = [];
    if (n > 0) parts.push(`${n} new ${n === 1 ? "turn" : "turns"} since your last message`);
    else if (k > 0) parts.push(`${k} ${k === 1 ? "turn" : "turns"} ended since your last message`);
    if (o.running) parts.push("running a turn now");
    lines.push(`- ${agentName(o.meta.agent)} session ${o.id}: ${parts.join(", ")}. Chat log: ${logPath(o.id)}`);
  }
  const changes = attachments.map((e) => {
    const by = e.by === "user" ? "You" : agentName(e.by);
    return e.type === "attach" ? `- ${by} attached ${e.goal}. Goal file: ${e.goalFile}` : `- ${by} detached ${e.goal}.`;
  });
  if (!lines.length && !changes.length) return null;
  return [
    ...(lines.length ? [HEAD, ...lines] : []),
    ...(changes.length ? [CHANGES_HEAD, ...changes] : []),
    TAIL,
  ].join("\n");
}
