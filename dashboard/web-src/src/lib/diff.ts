// A unified diff (git diff) as rows for the diff view: the hunk headers, and
// each line with its kind and its line numbers in the old and the new file.
// The file headers (diff --git, index, ---, +++) are left out.

export interface DiffRow {
  kind: "hunk" | "add" | "del" | "ctx"
  text: string
  /** Line number in the old file (del, ctx) and in the new file (add, ctx). */
  old: number | null
  new: number | null
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/

export function parseDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = []
  let o = 0
  let n = 0
  let inHunk = false
  for (const line of diff.split("\n")) {
    const h = HUNK.exec(line)
    if (h) {
      o = Number(h[1])
      n = Number(h[2])
      inHunk = true
      rows.push({ kind: "hunk", text: line, old: null, new: null })
      continue
    }
    if (!inHunk) continue
    if (line.startsWith("+")) rows.push({ kind: "add", text: line.slice(1), old: null, new: n++ })
    else if (line.startsWith("-")) rows.push({ kind: "del", text: line.slice(1), old: o++, new: null })
    else if (line.startsWith(" ")) rows.push({ kind: "ctx", text: line.slice(1), old: o++, new: n++ })
    // "\ No newline at end of file", the empty last line, and the next file's headers.
    else if (line.startsWith("diff ")) inHunk = false
  }
  return rows
}
