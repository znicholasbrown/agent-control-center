// Where an entity lives: its repo record, and its pages on GitHub.
import { repos } from "./store"
import type { Repo, Worktree } from "./types"

/** The repo record for a project's clone, by the clone's name. */
export const repoOf = (project: string, name: string): Repo | undefined =>
  repos.value.find((r) => r.projects.includes(project) && r.name === name)

const gh = (slug: string | null | undefined, ...parts: string[]) =>
  slug ? `https://github.com/${slug}${parts.length ? "/" + parts.map((p) => p.split("/").map(encodeURIComponent).join("/")).join("/") : ""}` : undefined

export const repoUrl = (r: Repo | undefined) => gh(r?.slug)
export const branchUrl = (r: Repo | undefined, branch: string | null | undefined) => (branch ? gh(r?.slug, "tree", branch) : undefined)
export const commitUrl = (r: Repo | undefined, sha: string | null | undefined) => (sha ? gh(r?.slug, "commit", sha) : undefined)
/** The branch compared with its base, as GitHub shows it. */
export const compareUrl = (r: Repo | undefined, base: string, branch: string | null | undefined) =>
  branch && r?.slug ? `https://github.com/${r.slug}/compare/${encodeURIComponent(base.replace(/^origin\//, ""))}...${encodeURIComponent(branch)}` : undefined
export const worktreeRepo = (w: Worktree) => repoOf(w.project, w.repo)
