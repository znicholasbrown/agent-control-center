// The ⋯ menu for a project, shared by the project cards and the project page.
import type { MenuItem } from "@/components/app/RowMenu.vue"
import { finishProject, setProjectStatus } from "./actions"
import { openProject } from "./ui"
import { ACTION_ICON, STATUS_ICON } from "./icons"
import type { Project } from "./types"

export function projectMenu(p: Project, onPage = false): MenuItem[] {
  const items: MenuItem[] = []
  if (!onPage) items.push({ label: "Open project", icon: ACTION_ICON.project, run: () => openProject(p.slug) })
  if (p.status !== "active") items.push({ label: "Mark active", icon: STATUS_ICON.active, run: () => setProjectStatus(p.slug, "active"), separatorBefore: !onPage })
  if (p.status !== "paused") items.push({ label: "Mark paused", icon: STATUS_ICON.paused, run: () => setProjectStatus(p.slug, "paused"), separatorBefore: p.status === "active" && !onPage })
  if (p.status !== "done") items.push({ label: "Mark finished, keep code", icon: STATUS_ICON.finished, run: () => setProjectStatus(p.slug, "done") })
  if (p.code_exists || p.status !== "done") items.push({ label: "Finish and delete code", icon: ACTION_ICON.remove, run: () => finishProject(p.slug), danger: true, separatorBefore: true })
  return items
}
