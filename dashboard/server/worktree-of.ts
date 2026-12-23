// Maps a path to the worktree that holds it, by real paths, so that a path
// through a symlink and a file that was since deleted map like any other.
import path from "node:path";
import { realpath } from "./util.ts";

export interface WorktreeRef { id: string; path: string; is_main?: unknown }

/**
 * A lookup over `worktrees`: the worktree whose real path is the longest
 * prefix of the real path of a given path (for a path that does not exist,
 * of its nearest existing parent), or null. A `main` checkout matches like
 * any other worktree here. Each path is resolved once per lookup object.
 */
export function worktreeLookup<W extends WorktreeRef>(worktrees: W[]): (p: string) => W | null {
  const real: [string, W][] = worktrees.map((w) => [realpath(w.path), w]);
  real.sort((a, b) => b[0].length - a[0].length);
  const seen = new Map<string, W | null>();
  return (p: string) => {
    let hit = seen.get(p);
    if (hit !== undefined) return hit;
    const rp = realpath(p);
    hit = real.find(([r]) => rp === r || rp.startsWith(r + path.sep))?.[1] ?? null;
    seen.set(p, hit);
    return hit;
  };
}

/** The id of the worktree that holds `p`; null outside every worktree and inside a `main` checkout. */
export function worktreeOf(p: string, worktrees: WorktreeRef[]): string | null {
  const w = worktreeLookup(worktrees)(p);
  return w && !w.is_main ? w.id : null;
}
