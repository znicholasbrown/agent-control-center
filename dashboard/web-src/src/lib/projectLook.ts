// Project icons and colors. PROJECT.md stores `icon:` (a Lucide icon name,
// such as folder-git-2, or a custom icon, <set>/<name>, from the center's
// icons/ folder) and `color:` (one of PROJECT_COLORS). Each color is a theme
// token, --project-<name>, defined in style.css.
import { shallowRef, type Component } from "vue"
import type { Project } from "./types"

export const PROJECT_COLORS = ["gray", "red", "orange", "amber", "lime", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"] as const
export type ProjectColor = (typeof PROJECT_COLORS)[number]

export const colorVar = (c: string) => `var(--project-${c})`

// Until a project has a color, derive a stable one from its slug.
export function projectColor(p: Pick<Project, "slug" | "color">): ProjectColor {
  if (p.color && (PROJECT_COLORS as readonly string[]).includes(p.color)) return p.color as ProjectColor
  let h = 0
  for (const ch of p.slug) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PROJECT_COLORS[1 + (h % (PROJECT_COLORS.length - 1))]   // skip gray for defaults
}

// The full icon set loads once, in its own chunk, so the page's first paint
// does not wait for 2,000+ icons. Names are matched without case or hyphens,
// so both "folder-git-2" (lucide.dev) and "FolderGit2" work.
const squash = (s: string) => s.toLowerCase().replace(/-/g, "")
export const iconIndex = shallowRef<Map<string, { name: string; component: Component }> | null>(null)
let loading: Promise<void> | null = null
export function loadIcons(): Promise<void> {
  // The deep path keeps the full set out of the main bundle: the package root
  // is also imported statically (for a few icons), so it cannot be split.
  loading ??= import("@lucide/vue/dist/esm/icons/index.mjs").then((m) => {
    const map = new Map<string, { name: string; component: Component }>()
    for (const [pascal, component] of Object.entries(m as Record<string, Component>)) {
      const key = squash(pascal)
      if (!map.has(key)) map.set(key, { name: toKebab(pascal), component: component as Component })
    }
    iconIndex.value = map
  })
  return loading
}
export const findIcon = (name: string | null | undefined) => (name ? iconIndex.value?.get(squash(name)) : undefined)

export function toKebab(pascal: string): string {
  return pascal
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .replace(/([a-zA-Z])([0-9])/g, "$1-$2")
    .toLowerCase()
}

// Shown in the picker before the user types: icons that fit software projects.
export const SUGGESTED_ICONS = [
  "folder", "folder-git-2", "layout-dashboard", "chart-column", "chart-line", "workflow", "git-branch", "git-pull-request",
  "rocket", "bot", "brain", "sparkles", "cloud", "server", "database", "database-zap", "plug", "plug-zap", "cpu", "network",
  "shield", "lock", "key-round", "users", "user-round", "building", "briefcase", "book-open", "pen-line", "palette",
  "component", "layers", "boxes", "package", "puzzle", "wrench", "hammer", "settings", "terminal", "code", "braces",
  "bug", "flask-conical", "telescope", "compass", "map", "globe", "orbit", "atom", "sunrise", "sun", "moon", "zap",
  "flame", "leaf", "gauge", "target", "flag", "trophy", "star", "heart", "bell", "mail", "message-square", "megaphone",
  "calendar", "clock", "list-checks", "kanban", "table", "file-text", "clipboard-list", "receipt", "wallet",
  "graduation-cap", "link", "hash", "infinity",
]

// ---- custom icons (icons/ in the center; see bin/icons) ---------------------
export interface CustomSet { id: string; label: string; icon?: string; icons: { name: string; mono: boolean }[] }
export const customSets = shallowRef<CustomSet[] | null>(null)
let loadingCustom: Promise<void> | null = null
export function loadCustomIcons(): Promise<void> {
  loadingCustom ??= fetch("/api/icons").then((r) => (r.ok ? r.json() : { sets: [] }))
    .then((j) => { customSets.value = Array.isArray(j?.sets) ? j.sets : [] })
    .catch(() => { customSets.value = []; loadingCustom = null })
  return loadingCustom
}

/** How to draw an icon: a Lucide component, or a custom file drawn as a mask (one color) or an image (brand colors). */
export type Glyph = { kind: "lucide"; component: Component } | { kind: "mask" | "image"; url: string }
export const customUrl = (ref: string) => `/icons/${ref}.svg`
export function glyphFor(ref: string | null | undefined): Glyph | undefined {
  if (!ref) return undefined
  const slash = ref.indexOf("/")
  if (slash < 0) {
    const l = findIcon(ref)
    return l && { kind: "lucide", component: l.component }
  }
  const set = customSets.value?.find((x) => x.id === ref.slice(0, slash))
  const icon = set?.icons.find((i) => i.name === ref.slice(slash + 1))
  return icon && { kind: icon.mono ? "mask" : "image", url: customUrl(ref) }
}
