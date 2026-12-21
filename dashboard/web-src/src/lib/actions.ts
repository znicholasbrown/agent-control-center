// Every write the page can make. The server re-checks state before each one;
// these flows add the confirmations and the Undo the design review asked for.
// Feedback for each write: its item shows pending while it runs (lib/feedback),
// a toast reports the result, and the item flashes once the page has the new state.
import { toast } from "vue-sonner"
import { flash, pending } from "./feedback"
import { ApiError, fetchState, patchSnapshot, post, projectName, projects, streamCheck, goalById } from "./store"
import { chatTo, confirm, router, ui, type StepControl } from "./ui"
import { adoptSession } from "./chats"
import { plain, plural } from "./format"
import type { CheckResult, Session, Worktree } from "./types"
import { sessionTitle } from "./sessions"

const done = () => fetchState()
/** Resolves true when the user confirmed and at least one worktree was removed. */
export async function removeWorktrees(wts: Worktree[]): Promise<boolean> {
  const byRepo = new Map<string, Worktree[]>()
  for (const w of wts) byRepo.set(`${w.project}/${w.repo}`, [...(byRepo.get(`${w.project}/${w.repo}`) ?? []), w])
  let ok = 0
  const r = await confirm({
    title: wts.length === 1 ? `Remove ${wts[0].name}?` : `Remove ${wts.length} worktrees?`,
    paragraphs: [wts.length === 1 ? "Deletes the folder and its local branch." : "Deletes each folder and its local branch."],
    groups: [...byRepo.entries()].sort().map(([k, ws]) => ({
      title: `${k.split("/")[1]} in ${projectName(k.split("/")[0])}`,
      items: ws.map((w) => ({ id: w.id, label: w.name })),
    })),
    ok: wts.length === 1 ? "Remove worktree" : `Remove ${wts.length} worktrees`,
    danger: true,
    run: (ids, ctl) => pending(ids.map((id) => `worktree:${id}`), async () => {
      for (const id of ids) {
        if (ctl.signal.aborted) break
        ctl.set(id, "running")
        try { await post("/api/worktree/remove", { id }); ok++; ctl.set(id, "done") }
        catch (e) {
          const err = e as ApiError
          // Ignored files no remote has (such as .env): list them here, and let
          // the user delete them with the worktree without leaving the dialog.
          const files = err.ignored
          if (files?.length) ctl.review(id, [`Has ignored files that no remote has a copy of.`], {
            files, summary: `Show ${plural(files.length, "file")}`, action: `Delete ${plural(files.length, "file")} and remove`,
            run: async () => { await post("/api/worktree/remove", { id, ignored: files }); ok++; void done() },
          })
          else ctl.set(id, "failed", [err.message])
        }
      }
      await done()
    }),
  })
  if (!r.ok && !ok) return false
  if (ui.selected?.kind === "worktree" && r.checked.includes(ui.selected.id)) ui.selected = null
  if (ok) toast.success(`Removed ${plural(ok, "worktree")}.`)
  return ok > 0
}

/** Remove sessions from the status page. The agent's transcript stays, so each can still be resumed. */
export async function removeSessions(ss: Session[]): Promise<boolean> {
  let ok = 0
  const r = await confirm({
    title: ss.length === 1 ? "Remove this session?" : `Remove ${ss.length} sessions?`,
    paragraphs: ["Removes it from the status page. You can still resume it, and it shows again if it runs."],
    groups: [{ title: "Sessions", items: ss.map((s) => ({ id: s.id, label: sessionTitle(s), detail: s.id.slice(0, 8) })) }],
    ok: ss.length === 1 ? "Remove session" : `Remove ${ss.length} sessions`,
    danger: true,
    run: (ids, ctl) => pending(ids.map((id) => `session:${id}`), async () => {
      for (const id of ids) {
        if (ctl.signal.aborted) break
        ctl.set(id, "running")
        try { await post("/api/session/remove", { id }); ok++; ctl.set(id, "done") }
        catch (e) { ctl.set(id, "failed", [(e as Error).message]) }
      }
      await done()
    }),
  })
  if (!r.ok && !ok) return false
  if (ui.selected?.kind === "session" && r.checked.includes(ui.selected.id)) ui.selected = null
  if (ok) toast.success(`Removed ${plural(ok, "session")}.`)
  return ok > 0
}

export async function setGoalStatus(id: string, status: string) {
  const t = goalById.value.get(id)
  if (!t) return
  const before = t.status_raw
  const key = `goal:${id}`
  try {
    await pending(key, async () => { await post("/api/goal/status", { id, status }); await done() })
    flash(key)
    toast.success(`Marked ${t.goal} ${status}.`, {
      duration: 8000,
      action: {
        label: "Undo",
        onClick: async () => {
          try {
            await pending(key, async () => { await post("/api/goal/status", { id, status: before, restore: true }); await done() })
            flash(key)
            toast.success(`Restored ${t.goal} to ${before}.`)
          } catch (e) { toast.error((e as Error).message) }
        },
      },
    })
  } catch (e) { toast.error((e as Error).message); done() }
}

/** Resolves true when the user confirmed and at least one goal changed. */
export async function bulkGoalStatus(ids: string[], status: string): Promise<boolean> {
  const ts = ids.map((id) => goalById.value.get(id)).filter((t) => !!t)
  let ok = 0
  const r = await confirm({
    title: `Mark ${plural(ts.length, "goal")} ${status}?`,
    groups: [{ title: "Goals", items: ts.map((t) => ({ id: t.id, label: plain(t.title), detail: t.id })) }],
    ok: `Mark ${plural(ts.length, "goal")} ${status}`,
    run: (checked, ctl) => pending(checked.map((id) => `goal:${id}`), async () => {
      for (const id of checked) {
        if (ctl.signal.aborted) break
        ctl.set(id, "running")
        try { await post("/api/goal/status", { id, status }); ok++; ctl.set(id, "done"); flash(`goal:${id}`) }
        catch (e) { ctl.set(id, "failed", [(e as Error).message]) }
      }
      await done()
    }),
  })
  if (r.ok && ok) toast.success(`Marked ${plural(ok, "goal")} ${status}.`)
  return r.ok && ok > 0
}

const PROJECT_LABEL: Record<string, string> = { active: "active", paused: "paused", done: "finished" }

export async function setProjectStatus(slug: string, status: string) {
  const before = projects.value.find((p) => p.slug === slug)?.status
  const key = `project:${slug}`
  try {
    await pending(key, async () => { await post("/api/project/status", { slug, status }); await done() })
    flash(key)
    toast.success(`Marked ${projectName(slug)} ${PROJECT_LABEL[status] ?? status}.`, {
      duration: 8000,
      action: before ? {
        label: "Undo",
        onClick: async () => {
          try {
            await pending(key, async () => { await post("/api/project/status", { slug, status: before }); await done() })
            flash(key)
            toast.success(`Restored ${projectName(slug)} to ${PROJECT_LABEL[before] ?? before}.`)
          } catch (e) { toast.error((e as Error).message) }
        },
      } : undefined,
    })
  } catch (e) { toast.error((e as Error).message); done() }
}

// Icon and color save at once; the picker shows the change, so no toast on success.
// Shown at once (patchSnapshot), saved in the background; a failed save
// shows an error and the next fetch puts the old look back.
export async function setProjectAppearance(slug: string, icon: string, color: string) {
  patchSnapshot((s) => ({ ...s, projects: s.projects.map((p) => (p.slug === slug ? { ...p, icon, color } : p)) }))
  try { await post("/api/project/appearance", { slug, icon, color }) }
  catch (e) { toast.error((e as Error).message) }
  done()
}

// Both deletions below open their dialog at once and run the server's check
// inside it, one step at a time (ConfirmRequest.check), so the question never
// arrives late and the user sees what is being checked. The delete itself is
// the last step.
const steps = (labels: [string, string][]) => labels.map(([id, label]) => ({ id, label, state: "waiting" as const }))
const CLONE_STEPS: [string, string][] = [
  ["scan", "Read the clone's current state"],
  ["worktrees", "No worktrees still use this clone"],
  ["folder", "The folder holds only the clone"],
  ["commits", "Every commit is on the remote, with no uncommitted changes or stashes"],
  ["ignored", "List ignored files that would be deleted"],
]
const PROJECT_STEPS: [string, string][] = [
  ["scan", "Read the project's current state"],
  ["sessions", "No sessions are open in this project"],
  ["worktrees", "Every worktree is safe to remove"],
  ["clones", "Every clone has all its work on the remote"],
]
/**
 * After a check, for a server from before ?stream=1 that reports no steps:
 * with no blockers every step passed; with blockers the dialog lists them,
 * since it cannot tell which step they belong to. Returns the list to show.
 */
function settle(ctl: StepControl, ids: [string, string][], chk: CheckResult, reported: boolean): string[] | undefined {
  if (reported) return undefined
  if (!chk.blockers.length) for (const [id] of ids) ctl.set(id, "done", undefined, true)
  return chk.blockers.length ? chk.blockers : undefined
}
const ignoredNote = (ig: string[]) => (ig.length
  ? { listTitle: "Also deletes these ignored files. No remote has a copy:", list: ig }
  : { listTitle: undefined, list: undefined })

export async function finishProject(slug: string) {
  const name = projectName(slug)
  let chk: CheckResult | null = null
  let message = ""
  const r = await confirm({
    title: `Finish ${name} and delete its code?`,
    ok: "Finish and delete code",
    danger: true,
    steps: steps(PROJECT_STEPS),
    check: async (ctl) => {
      let reported = false
      chk = await streamCheck(`/api/project/check?slug=${encodeURIComponent(slug)}`, (...a) => { reported = true; ctl.set(...a) }, ctl.signal)
      const list = settle(ctl, PROJECT_STEPS, chk, reported)
      if (chk.blockers.length) return { title: `${name} cannot be finished yet`, paragraphs: ["Push or remove this work first."], list, ok: undefined }
      const open = chk.open_goals ?? []
      return {
        paragraphs: [
          `Deletes ${plural(chk.worktrees?.length ?? 0, "worktree")} and ${plural(chk.clones?.length ?? 0, "clone")}. Marks ${plural(open.length, "open goal")} done and the project finished.`,
          "Run /finish-project afterward to write the outcome and update the tracker.",
        ],
        ...ignoredNote(chk.ignored),
      }
    },
    run: (_ids, ctl) => pending(`project:${slug}`, async () => {
      ctl.add({ id: "delete", label: "Delete the code and mark the project finished", state: "running" })
      try {
        message = (await post<{ message: string }>("/api/project/archive", { slug, ignored: chk!.ignored })).message
        ctl.set("delete", "done")
      } catch (e) { ctl.set("delete", "failed", [(e as Error).message]) }
      await done()
    }),
  })
  if (r.ok && message) { flash(`project:${slug}`); toast.success(message) }
}

export async function removeClone(slug: string, repo: string) {
  let chk: CheckResult | null = null
  let message = ""
  const r = await confirm({
    title: `Remove the ${repo} clone from ${projectName(slug)}?`,
    ok: "Remove clone",
    danger: true,
    steps: steps(CLONE_STEPS),
    check: async (ctl) => {
      let reported = false
      chk = await streamCheck(`/api/clone/check?project=${encodeURIComponent(slug)}&repo=${encodeURIComponent(repo)}`, (...a) => { reported = true; ctl.set(...a) }, ctl.signal)
      const list = settle(ctl, CLONE_STEPS, chk, reported)
      if (chk.blockers.length) return { title: `The ${repo} clone cannot be removed`, list, ok: undefined }
      return { paragraphs: [`Deletes projects/${slug}/code/${repo}.`], ...ignoredNote(chk.ignored) }
    },
    run: (_ids, ctl) => pending(`clone:${slug}/${repo}`, async () => {
      ctl.add({ id: "delete", label: `Delete projects/${slug}/code/${repo}`, state: "running" })
      try {
        message = (await post<{ message: string }>("/api/clone/remove", { project: slug, repo, ignored: chk!.ignored })).message
        ctl.set("delete", "done")
      } catch (e) { ctl.set("delete", "failed", [(e as Error).message]) }
      await done()
    }),
  })
  if (r.ok && message) toast.success(message)
}

/** The control center's icon and color; the sidebar and the tab icon use them. */
export async function setCenterAppearance(icon: string, color: string) {
  patchSnapshot((s) => ({ ...s, center: { ...s.center, icon, color } }))
  try { await post("/api/center/appearance", { icon, color }) }
  catch (e) { toast.error((e as Error).message) }
  done()
}

/**
 * Continue in chat: open the chat for a session that started in a terminal.
 * The server makes the chat the first time (POST /api/chat/adopt); the chat
 * shows the session's earlier turns from its transcript.
 */
export async function continueInChat(session: Pick<Session, "id">) {
  try {
    const id = await adoptSession(session.id)
    await fetchState()
    await router.push(chatTo(id))
  } catch (e) {
    toast.error((e as Error).message)
  }
}

export async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); toast.success("Copied") }
  catch { toast.error("Copy failed") }
}
