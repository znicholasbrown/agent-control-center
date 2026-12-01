// Every write the page can make. The server re-checks state before each one;
// these flows add the confirmations and the Undo the design review asked for.
import { toast } from "vue-sonner"
import { ApiError, fetchState, getJSON, post, projectName, projects, taskById } from "./store"
import { confirm, ui } from "./ui"
import { plain, plural } from "./format"
import type { CheckResult, Worktree } from "./types"

const done = () => fetchState()

// Retry once after the user confirms the ignored files the server listed.
async function postWithIgnored(path: string, body: Record<string, unknown>, what: string) {
  try {
    return await post(path, body)
  } catch (e) {
    const err = e as ApiError
    if (!err.ignored?.length) throw err
    const r = await confirm({
      title: `Removing ${what} deletes ignored files`,
      paragraphs: ["Git ignores these files, so no remote has a copy. They are deleted with the folder."],
      list: err.ignored,
      ok: "Delete them too",
      danger: true,
    })
    if (!r.ok) throw new Error("Cancelled. Nothing was removed.")
    return post(path, { ...body, ignored: err.ignored })
  }
}

export async function removeWorktrees(wts: Worktree[]) {
  const byRepo = new Map<string, Worktree[]>()
  for (const w of wts) byRepo.set(`${w.project}/${w.repo}`, [...(byRepo.get(`${w.project}/${w.repo}`) ?? []), w])
  const r = await confirm({
    title: wts.length === 1 ? `Remove ${wts[0].name}?` : `Remove ${wts.length} worktrees?`,
    paragraphs: [
      "This runs git worktree remove on each folder and deletes its local branch. Before each removal, the server checks again that no work is lost.",
      ...(wts.length > 1 ? ["Clear a box to keep a worktree."] : []),
    ],
    groups: [...byRepo.entries()].sort().map(([k, ws]) => {
      const reasons = new Map<string, number>()
      ws.forEach((w) => reasons.set(w.cleanup?.reason ?? "", (reasons.get(w.cleanup?.reason ?? "") ?? 0) + 1))
      return {
        title: `${k.split("/")[1]} in ${projectName(k.split("/")[0])}`,
        note: [...reasons].map(([t, n]) => `${plural(n, "worktree")}: ${t.charAt(0).toLowerCase()}${t.slice(1)}.`).join(" "),
        items: ws.map((w) => ({ id: w.id, label: w.name })),
      }
    }),
    ok: wts.length === 1 ? "Remove worktree" : `Remove ${wts.length} worktrees`,
    danger: true,
  })
  if (!r.ok || !r.checked.length) return
  let ok = 0
  const failed: string[] = []
  for (const id of r.checked) {
    try { await postWithIgnored("/api/worktree/remove", { id }, id.split("/").pop()!); ok++ }
    catch (e) { failed.push(`${id.split("/").pop()}: ${(e as Error).message}`) }
  }
  if (ui.selected?.kind === "worktree" && r.checked.includes(ui.selected.id)) ui.selected = null
  if (failed.length) toast.error(`Removed ${ok}. Could not remove ${failed.length}.`, { description: failed[0] })
  else toast.success(`Removed ${plural(ok, "worktree")}.`)
  done()
}

export async function setTaskStatus(id: string, status: string) {
  const t = taskById.value.get(id)
  if (!t) return
  const before = t.status_raw
  try {
    await post("/api/task/status", { id, status })
    toast.success(`Marked ${t.task} ${status}.`, {
      duration: 8000,
      action: {
        label: "Undo",
        onClick: async () => {
          try { await post("/api/task/status", { id, status: before, restore: true }); toast(`Restored ${t.task} to ${before}.`) }
          catch (e) { toast.error((e as Error).message) }
          done()
        },
      },
    })
  } catch (e) { toast.error((e as Error).message) }
  done()
}

export async function bulkTaskStatus(ids: string[], status: string) {
  const ts = ids.map((id) => taskById.value.get(id)).filter((t) => !!t)
  const r = await confirm({
    title: `Mark ${plural(ts.length, "task")} ${status}?`,
    paragraphs: [`This sets the status to ${status} in each handoff file. Clear a box to skip a task.`],
    groups: [{ title: "Tasks", items: ts.map((t) => ({ id: t.id, label: plain(t.title), detail: t.id })) }],
    ok: `Mark ${plural(ts.length, "task")} ${status}`,
  })
  if (!r.ok) return
  let ok = 0
  const failed: string[] = []
  for (const id of r.checked) {
    try { await post("/api/task/status", { id, status }); ok++ } catch (e) { failed.push((e as Error).message) }
  }
  if (failed.length) toast.error(`Updated ${ok}. ${failed.length} failed.`, { description: failed[0] })
  else toast.success(`Marked ${plural(ok, "task")} ${status}.`)
  done()
}

export async function setProjectStatus(slug: string, status: string) {
  const before = projects.value.find((p) => p.slug === slug)?.status
  try {
    await post("/api/project/status", { slug, status })
    toast.success(`Set ${projectName(slug)} to ${status}.`, {
      duration: 8000,
      action: before ? {
        label: "Undo",
        onClick: async () => {
          try { await post("/api/project/status", { slug, status: before }); toast(`Restored ${projectName(slug)} to ${before}.`) }
          catch (e) { toast.error((e as Error).message) }
          done()
        },
      } : undefined,
    })
  } catch (e) { toast.error((e as Error).message) }
  done()
}

export async function finishProject(slug: string) {
  const name = projectName(slug)
  const pending = toast.loading(`Checking ${name}. This reads every worktree and clone.`)
  let chk: CheckResult
  try { chk = await getJSON(`/api/project/check?slug=${encodeURIComponent(slug)}`) }
  catch (e) { toast.error((e as Error).message, { id: pending }); return }
  toast.dismiss(pending)
  if (chk.blockers.length) {
    await confirm({
      title: `${name} cannot be finished yet`,
      paragraphs: ["Finishing deletes the project's code, so it stops when work could be lost. Push or remove this work, then try again."],
      list: chk.blockers,
    })
    return
  }
  const open = chk.open_tasks ?? []
  const r = await confirm({
    title: `Finish ${name}?`,
    paragraphs: [
      "This does the file work of /finish-project:",
      `It removes ${plural(chk.worktrees?.length ?? 0, "worktree")} and ${plural(chk.clones?.length ?? 0, "clone")} in code/. It marks ${plural(open.length, "open handoff")} done. It sets the project to done in PROJECT.md and projects/INDEX.md.`,
      `${chk.outcome_missing ? "The Outcome section is empty. " : ""}This does not write the Outcome, save learnings, or update the tracker. Run /finish-project in an agent session for those.`,
    ],
    listTitle: chk.ignored.length ? "These ignored files are deleted too. No remote has a copy." : undefined,
    list: chk.ignored.length ? chk.ignored : undefined,
    ok: "Finish project",
    danger: true,
  })
  if (!r.ok) return
  try {
    const res = await post<{ message: string }>("/api/project/archive", { slug, ignored: chk.ignored })
    toast.success(res.message)
  } catch (e) { toast.error((e as Error).message) }
  done()
}

export async function removeClone(slug: string, repo: string) {
  let chk: CheckResult
  try { chk = await getJSON(`/api/clone/check?project=${encodeURIComponent(slug)}&repo=${encodeURIComponent(repo)}`) }
  catch (e) { toast.error((e as Error).message); return }
  if (chk.blockers.length) {
    await confirm({ title: `The ${repo} clone cannot be removed`, list: chk.blockers })
    return
  }
  const r = await confirm({
    title: `Remove the ${repo} clone from ${projectName(slug)}?`,
    paragraphs: [`This deletes projects/${slug}/code/${repo}. The remote has every commit in it, so git clone brings it back.`],
    listTitle: chk.ignored.length ? "These ignored files are deleted too:" : undefined,
    list: chk.ignored.length ? chk.ignored : undefined,
    ok: "Remove clone",
    danger: true,
  })
  if (!r.ok) return
  try { toast.success((await post<{ message: string }>("/api/clone/remove", { project: slug, repo, ignored: chk.ignored })).message) }
  catch (e) { toast.error((e as Error).message) }
  done()
}

export async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); toast.success("Copied.") }
  catch { toast.error("Copy failed. Select the text and copy it.") }
}
