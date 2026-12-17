// What the filter query can test on each kind of row, and which kinds each
// page lists. The query language itself is in query.ts.
import { computed } from "vue"
import { hasLocalWork } from "./format"
import { chats, now, projectName, projects, repos, sessions, tasks, worktrees } from "./store"
import { matchItem, suggest, type Facts, type Item, type Key, type Kind, type Page } from "./query"
import { tokens, ui, type View } from "./ui"
import type { ChatSummary, Project, Repo, Session, Task, Worktree } from "./types"

const TASK: Kind = {
  name: "task",
  is: { active: "active task", paused: "paused task", cleanup: "task that needs cleanup", finished: "finished task" },
  has: { worktree: "has a worktree", branch: "has a branch", ticket: "has a ticket", session: "has a session" },
}
const WORKTREE: Kind = {
  name: "worktree",
  is: {
    local: "has changed files or unpushed commits",
    pushed: "pushed, no PR",
    open: "has an open PR",
    draft: "has a draft PR",
    merged: "merged",
    released: "merged and released",
    unreleased: "merged, not released",
    ready: "safe to remove",
    gone: "remote branch deleted",
    missing: "folder is missing",
  },
  has: { task: "has a task", pr: "has a PR", branch: "has a branch" },
}
const SESSION: Kind = {
  name: "session",
  is: { "needs-you": "needs you", waiting: "waiting for you", working: "working", idle: "idle", lost: "lost", ended: "ended" },
  has: { worktree: "has a worktree", project: "has a project" },
}
const CHAT: Kind = {
  name: "chat",
  is: { working: "working", "needs-you": "needs you", waiting: "waiting for you", archived: "archived", open: "not archived" },
  has: { task: "has a task" },
}
const REPO: Kind = {
  name: "repo",
  is: { unreleased: "has merged commits that are not released" },
  has: { releases: "has releases" },
}
const PROJECT: Kind = {
  name: "project",
  is: { active: "active project", paused: "paused project", finished: "finished project" },
  has: { code: "has code on disk", outcome: "has an outcome" },
}

const BUCKET_IS: Record<Task["bucket"], string> = { inflight: "active", paused: "paused", dangling: "cleanup", archived: "finished" }
const repoOf = (worktreeId: string | null | undefined) => (worktreeId ? [worktreeId.split("/")[1]] : [])
const yes = (pairs: Record<string, unknown>) => Object.keys(pairs).filter((k) => pairs[k])

export const facts = {
  task: (t: Task): Facts => ({
    project: [t.project], repo: t.repo ? [t.repo] : repoOf(t.worktree_id),
    is: [BUCKET_IS[t.bucket]],
    has: yes({ worktree: t.worktree_id, branch: t.branch, ticket: t.ticket && t.ticket !== "none", session: t.sessions.length }),
    updated: t.last_activity, text: [t.id, t.title, t.branch, t.repo, t.ticket, t.worktree_id],
  }),
  worktree: (w: Worktree): Facts => {
    const s = w.merge?.state
    return {
      project: [w.project], repo: [w.repo],
      is: yes({
        local: hasLocalWork(w), pushed: s === "pushed", open: s === "open", draft: s === "open" && w.pr?.isDraft,
        merged: s === "merged" || s === "merged-elsewhere", released: w.released?.state === "released",
        unreleased: w.released?.state === "unreleased", ready: w.cleanup?.suggested, gone: s === "gone", missing: w.missing,
      }),
      has: yes({ task: w.task_id, pr: w.pr, branch: w.branch }),
      updated: w.last_activity, text: [w.id, w.branch, w.task_id, w.merge?.label, w.pr?.title, w.pr ? `#${w.pr.number}` : null],
    }
  },
  session: (s: Session): Facts => ({
    project: s.project ? [s.project] : [], repo: repoOf(s.worktree_id),
    is: [s.state], has: yes({ worktree: s.worktree_id, project: s.project }),
    updated: s.last_activity, text: [s.id, s.cwd, s.first_prompt, s.last_prompt, s.worktree_id, s.title, s.summary?.doing, s.summary?.needs_you],
  }),
  chat: (c: ChatSummary): Facts => ({
    project: [c.project], repo: [],
    is: [c.state, c.archived ? "archived" : "open"], has: yes({ task: c.tasks.length }),
    updated: c.last_at, text: [c.title, c.id, ...c.tasks, ...c.agents],
  }),
  repo: (r: Repo): Facts => ({
    project: r.projects, repo: [r.name],
    is: yes({ unreleased: (r.release.unreleased_count ?? 0) > 0 }), has: yes({ releases: r.release.tag }),
    updated: r.trunk_head?.date ?? null, text: [r.name, r.slug, ...r.projects],
  }),
  project: (p: Project): Facts => ({
    project: [p.slug], repo: p.clones.map((c) => c.repo),
    is: [p.status === "done" ? "finished" : p.status], has: yes({ code: p.code_exists, outcome: p.has_outcome }),
    updated: null, text: [p.slug, p.name, ...p.clones.map((c) => c.repo)],
  }),
}

const PAGES: Record<View, Page> = {
  home: { kinds: [TASK, WORKTREE, SESSION, REPO] },
  tasks: { kinds: [TASK] },
  task: { kinds: [TASK] },
  worktrees: { kinds: [WORKTREE] },
  releases: { kinds: [REPO] },
  sessions: { kinds: [SESSION] },
  projects: { kinds: [PROJECT] },
  project: { kinds: [TASK, WORKTREE, SESSION], scoped: true },
  settings: { kinds: [] },
  chats: { kinds: [CHAT] },
  chat: { kinds: [] },
  "chat-new": { kinds: [] },
}
// A project's own pages (and the project page) are scoped: project: does not apply there.
export const page = computed<Page>(() => (ui.scope ? { ...PAGES[ui.view], scoped: true } : PAGES[ui.view]))

const keep = <T>(kind: Kind, f: (x: T) => Facts) => (x: T) => {
  const fx = f(x)
  return (!ui.scope || fx.project.includes(ui.scope)) && matchItem(tokens.value, fx, kind, page.value, now.value)
}
/** Whether a row passes the filter query on the current page. */
export const keepTask = keep(TASK, facts.task)
export const keepWorktree = keep(WORKTREE, facts.worktree)
export const keepSession = keep(SESSION, facts.session)
export const keepChat = keep(CHAT, facts.chat)
export const keepRepo = keep(REPO, facts.repo)
export const keepProject = keep(PROJECT, facts.project)

/** Every row the current page could show, for suggestion counts. */
const pageItems = computed<Item[]>(() => {
  const inPage = (p: string | null | undefined) => !ui.scope || p === ui.scope
  const out: Item[] = []
  for (const kind of page.value.kinds) {
    if (kind === TASK) for (const t of tasks.value) { if (inPage(t.project)) out.push({ kind, facts: facts.task(t) }) }
    if (kind === WORKTREE) for (const w of worktrees.value) { if (!w.is_main && inPage(w.project)) out.push({ kind, facts: facts.worktree(w) }) }
    if (kind === SESSION) for (const s of sessions.value) { if (inPage(s.project)) out.push({ kind, facts: facts.session(s) }) }
    if (kind === CHAT) for (const c of chats.value) { if (inPage(c.project)) out.push({ kind, facts: facts.chat(c) }) }
    if (kind === REPO) for (const r of repos.value) out.push({ kind, facts: facts.repo(r) })
    if (kind === PROJECT) for (const p of projects.value) out.push({ kind, facts: facts.project(p) })
  }
  return out
})

const valueName = (key: Key, value: string) => (key === "project" ? projectName(value) : undefined)
/** The suggestion menu for the word being typed. */
export const suggestFor = (draft: string) => suggest(draft, tokens.value, pageItems.value, page.value, now.value, valueName)
