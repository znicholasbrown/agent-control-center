// The session panel's file helpers: tool paths as project paths, and the open
// file tabs. Every path the page sends is relative to the center root, for
// example projects/demo/goals/t1.md (server chat-files.ts).
// Pure, so the unit tests import it without the page (tests/web-chat.test.ts).

/** At most this many file tabs; opening another closes the oldest tab without edits. */
export const MAX_TABS = 5

/** Resolves "." and ".." in a slash path. */
function normalize(p: string): string {
  const out: string[] = []
  for (const part of p.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") out.pop()
    else out.push(part)
  }
  return "/" + out.join("/")
}

/**
 * A tool item's path (absolute, or relative to the session's cwd) as a
 * center-relative path in the project, or null when it is outside the project.
 * The center root is the part of the cwd before its first /projects/<project>/:
 * a repo that itself holds projects/<project>/... must not map its files onto
 * the center's files of the same name (a save would write the wrong file).
 */
export function centerPath(p: string, cwd: string, project: string): string | null {
  const marker = `/projects/${project}/`
  const dir = normalize(cwd) + "/"
  const i = dir.indexOf(marker)
  if (i < 0) return null
  const base = dir.slice(0, i + marker.length)
  const abs = normalize(p.startsWith("/") ? p : `${cwd}/${p}`)
  return abs.startsWith(base) ? abs.slice(i + 1) : null
}

/**
 * The tabs after opening `path`. An open path changes nothing. With
 * MAX_TABS open, the oldest tab without edits closes; when every tab has
 * edits, none closes, so no edit is lost.
 */
export function openTab(tabs: string[], path: string, edited: Set<string>, max = MAX_TABS): string[] {
  if (tabs.includes(path)) return tabs
  let next = tabs
  if (tabs.length >= max) {
    const drop = tabs.find((t) => !edited.has(t))
    if (drop !== undefined) next = tabs.filter((t) => t !== drop)
  }
  return [...next, path]
}

/** The last part of a path. */
export const fileName = (p: string) => p.slice(p.lastIndexOf("/") + 1)

/** The folder part of a path, without the trailing slash. */
export const folderOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")))

/**
 * Where a project file is: in a worktree (code/<repo>/<worktree>/...) or in
 * the project's own docs. `rel` is the path inside the worktree, or inside
 * the project for docs. The panel shows the repo and worktree as badges and
 * `rel` as the folders and the name.
 */
export interface FilePlace { repo: string | null; worktree: string | null; rel: string }
export function locate(path: string, project: string): FilePlace {
  const prefix = `projects/${project}/`
  const rel = path.startsWith(prefix) ? path.slice(prefix.length) : path
  // A session's worktree may be in another project.
  const m = /^(?:projects\/[^/]+\/)?code\/([^/]+)\/([^/]+)\/(.+)$/.exec(rel)
  return m ? { repo: m[1], worktree: m[2], rel: m[3] } : { repo: null, worktree: null, rel }
}

/** The images the browser draws; the panel shows them as images (server chat-files.ts imageType). */
const IMAGE_EXTS = ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg"]

/** The kind of file, for its icon and how the panel shows it. */
export function fileKind(p: string): "doc" | "image" | "code" | "other" {
  const ext = p.slice(p.lastIndexOf(".") + 1).toLowerCase()
  if (["md", "markdown", "txt"].includes(ext)) return "doc"
  if (IMAGE_EXTS.includes(ext)) return "image"
  if (["ts", "tsx", "js", "mjs", "cjs", "vue", "py", "rs", "go", "sh", "css", "html", "json", "yaml", "yml", "toml", "sql"].includes(ext)) return "code"
  return "other"
}

/** The name split around the first case-insensitive match of `q`, to mark it. */
export function splitMatch(name: string, q: string): [string, string, string] {
  const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1
  return i < 0 ? [name, "", ""] : [name.slice(0, i), name.slice(i, i + q.length), name.slice(i + q.length)]
}
