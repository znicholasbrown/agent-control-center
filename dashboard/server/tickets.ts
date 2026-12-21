// Turn a goal file's `ticket:` value into a link and a short label, using the
// project's `tracker:` (PROJECT.md frontmatter) to place bare ids.
//
// Accepted ticket values:
//   a URL                  -> itself; the label is the issue id or repo#number
//   ABC-123                -> Linear (workspace from a linear.app tracker URL)
//                             or Jira (site from the tracker URL, /browse/ABC-123)
//   owner/repo#12          -> GitHub issue
//   #12 or 12              -> GitHub issue in the tracker's repo
// Anything else stays plain text. `none` means no ticket.

export type TicketKind = "linear" | "github" | "jira" | "link";
export interface TicketLink { url: string | null; label: string; kind: TicketKind | null }

type Tracker = unknown; // "none", a string, or a map such as { type, project, team, ... }

const ISSUE_ID = /^[A-Z][A-Z0-9]*-\d+$/;

function trackerStrings(t: Tracker): string[] {
  if (typeof t === "string") return [t];
  if (t && typeof t === "object" && !Array.isArray(t)) return Object.values(t as Record<string, unknown>).filter((v): v is string => typeof v === "string");
  return [];
}
const trackerType = (t: Tracker) => (t && typeof t === "object" && !Array.isArray(t) ? String((t as Record<string, unknown>).type ?? "") : "").toLowerCase();

/** The Linear workspace named in a tracker's URLs (linear.app/<workspace>/...). */
export function linearWorkspace(t: Tracker): string | null {
  for (const s of trackerStrings(t)) {
    const m = /linear\.app\/([^/\s]+)/.exec(s);
    if (m) return m[1];
  }
  return null;
}
const githubRepo = (t: Tracker) => {
  for (const s of trackerStrings(t)) {
    const m = /github\.com\/([^/\s]+)\/([^/\s#?]+)/.exec(s);
    if (m) return `${m[1]}/${m[2]}`;
  }
  return null;
};
const jiraSite = (t: Tracker) => {
  for (const s of trackerStrings(t)) {
    const m = /^(https:\/\/[^/\s]+)/.exec(s);
    if (m && (trackerType(t) === "jira" || /atlassian\.net/.test(m[1]))) return m[1];
  }
  return null;
};

function fromUrl(raw: string): TicketLink {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { url: null, label: raw, kind: null };
  }
  const id = /\b([A-Z][A-Z0-9]*-\d+)\b/.exec(u.pathname)?.[1];
  if (u.hostname.endsWith("linear.app")) return { url: raw, label: id ?? raw, kind: "linear" };
  const gh = /^\/([^/]+)\/([^/]+)\/(?:issues|pull)\/(\d+)/.exec(u.pathname);
  if (u.hostname === "github.com" && gh) return { url: raw, label: `${gh[2]}#${gh[3]}`, kind: "github" };
  if (u.pathname.startsWith("/browse/") && id) return { url: raw, label: id, kind: "jira" };
  return { url: raw, label: id ?? u.hostname, kind: "link" };
}

/**
 * The link for a ticket value. `fallbackLinear` is the one Linear workspace the
 * center's projects use, for a bare id in a project without a tracker.
 */
export function ticketLink(ticket: unknown, tracker: Tracker, fallbackLinear: string | null = null): TicketLink | null {
  if (typeof ticket !== "string") return null;
  const raw = ticket.trim();
  if (!raw || raw.toLowerCase() === "none") return null;
  if (/^https?:\/\//i.test(raw)) return /^https:\/\//i.test(raw) ? fromUrl(raw) : { url: null, label: raw, kind: null };

  if (ISSUE_ID.test(raw)) {
    const type = trackerType(tracker);
    const jira = type === "jira" || type === "" ? jiraSite(tracker) : null;
    if (jira) return { url: `${jira}/browse/${raw}`, label: raw, kind: "jira" };
    const ws = linearWorkspace(tracker) ?? (type === "" || type === "linear" ? fallbackLinear : null);
    if (ws) return { url: `https://linear.app/${ws}/issue/${raw}`, label: raw, kind: "linear" };
    return { url: null, label: raw, kind: null };
  }
  const full = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(raw);
  if (full) return { url: `https://github.com/${full[1]}/issues/${full[2]}`, label: raw, kind: "github" };
  const num = /^#?(\d+)$/.exec(raw);
  const repo = githubRepo(tracker);
  if (num && repo) return { url: `https://github.com/${repo}/issues/${num[1]}`, label: `${repo.split("/")[1]}#${num[1]}`, kind: "github" };
  return { url: null, label: raw, kind: null };
}

/** Every ticket in a value that may list several ("ENG-1, ENG-2"), each placed by ticketLink. */
export function ticketLinks(ticket: unknown, tracker: Tracker, fallbackLinear: string | null = null): TicketLink[] {
  if (typeof ticket !== "string") return [];
  return ticket.split(/\s*,\s*|\s+/).map((t) => ticketLink(t, tracker, fallbackLinear)).filter((l): l is TicketLink => !!l);
}
