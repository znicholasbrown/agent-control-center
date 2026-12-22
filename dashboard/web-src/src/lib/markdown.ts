// A small Markdown renderer for goal files and session messages. It escapes
// all text first and allows only http(s) links, so its output is safe for
// v-html. Links open in a new tab; a bare http(s) URL becomes a link too.
// With fileLinks, a link to a path, and a code span that looks like a path
// (it has a "/" and a file name with an extension, optionally ":line"),
// become file links: <a data-file="path" role="button" tabindex="0">. The page
// that shows the HTML handles their clicks (the session opens the file).
// Tables follow GitHub's rules, as the file view's renderer (markdown-view.ts) does.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

export interface MarkdownOptions { fileLinks?: boolean }

const URL_RE = /^https?:\/\/\S+$/
// A path: no spaces or scheme; a "/" in it; a last part with an extension; an optional :line or :line:col.
const PATH_RE = /^(?![a-z][a-z0-9+.-]*:\/\/)[\w.@~+-]*(?:\/[\w.@~+-]+)+\.[A-Za-z0-9]+(?::\d+(?::\d+)?)?$/
// Text is already escaped here; both are attribute-safe.
const external = (href: string, label: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`
const fileLink = (p: string, label: string) => `<a data-file="${p}" role="button" tabindex="0">${label}</a>`
const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e as string]!)

function inline(s: string, o: MarkdownOptions) {
  // Code spans first: their text stays as it is.
  return s.replace(/\u0000/g, "").split(/(`[^`]+`)/).map((part, i) => {
    if (i % 2) {
      const raw = part.slice(1, -1)
      const code = `<code>${esc(raw)}</code>`
      if (URL_RE.test(raw)) return external(esc(raw), code)
      return o.fileLinks && PATH_RE.test(raw) ? fileLink(esc(raw), code) : code
    }
    // Links become placeholders, so the bare URL step does not touch them.
    const links: string[] = []
    const hold = (html: string) => `\u0000${links.push(html) - 1}\u0000`
    const text = esc(part)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label: string, href: string) => {
        if (/^https?:/.test(href)) return hold(external(href, label))
        if (o.fileLinks && !/^[a-z][a-z0-9+.-]*:/i.test(unesc(href)) && /[\w)]$/.test(href)) return hold(fileLink(href, label))
        return all
      })
      .replace(/https?:\/\/[^\s<]+/g, (url) => {
        // Sentence punctuation after a URL is not part of it.
        const m = /^(.*?)([.,;:!?)]*)$/.exec(url)!
        return hold(external(m[1], m[1])) + m[2]
      })
    return text.replace(/\u0000(\d+)\u0000/g, (_, n) => links[Number(n)])
  }).join("")
}

const HEADING = /^(#{1,3})\s+(.*)/
const LIST_ITEM = /^\s*([-*]|\d+\.)\s+(.*)/

/** The cells of a table row. `\|` is a pipe inside a cell, also in a code span. */
function cells(row: string): string[] {
  const parts = row.trim().replace(/^\|/, "").split(/(?<!\\)\|/)
  if (parts.length > 1 && !parts[parts.length - 1].trim()) parts.pop()   // the closing pipe
  return parts.map((c) => c.trim().replace(/\\\|/g, "|"))
}

/** The table that starts at lines[at] (a header row, then a delimiter row such as |---|:-:|), and the line after it; null when none starts there. */
function tableAt(lines: string[], at: number, o: MarkdownOptions): { html: string; next: number } | null {
  const [head, rule] = [lines[at], lines[at + 1]]
  if (!head.includes("|") || !rule?.includes("|") || HEADING.test(head) || LIST_ITEM.test(head)) return null
  const marks = cells(rule)
  const names = cells(head)
  if (marks.length !== names.length || !marks.every((m) => /^:?-+:?$/.test(m))) return null
  const align = marks.map((m) => (m.endsWith(":") ? (m.startsWith(":") ? "center" : "right") : ""))
  // A short row gets empty cells; cells past the header's count are dropped.
  const row = (tag: "th" | "td", cs: string[]) =>
    `<tr>${align.map((a, i) => `<${tag}${a && ` style="text-align:${a}"`}>${inline(cs[i] ?? "", o)}</${tag}>`).join("")}</tr>`
  const body: string[] = []
  let next = at + 2
  for (; next < lines.length; next++) {
    const l = lines[next]
    if (!l.trim() || l.startsWith("```") || HEADING.test(l) || LIST_ITEM.test(l)) break
    body.push(row("td", cells(l)))
  }
  return { html: `<table><thead>${row("th", names)}</thead>${body.length ? `<tbody>${body.join("")}</tbody>` : ""}</table>`, next }
}

export function renderMarkdown(text: string, o: MarkdownOptions = {}): { frontmatter: string; html: string } {
  let frontmatter = ""
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/)
  if (m) { frontmatter = m[1]; text = text.slice(m[0].length) }
  const out: string[] = []
  let list: { tag: "ul" | "ol"; items: string[] } | null = null
  let para: string[] = []
  let code: string[] | null = null
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(" "), o)}</p>`); para = [] } }
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i, o)}</li>`).join("")}</${list.tag}>`); list = null } }
  const lines = text.replace(/<!--[\s\S]*?-->/g, "").split("\n")
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (code) {
      if (raw.startsWith("```")) { out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`); code = null } else code.push(raw)
      continue
    }
    if (raw.startsWith("```")) { flushPara(); flushList(); code = []; continue }
    const table = tableAt(lines, i, o)
    if (table) { flushPara(); flushList(); out.push(table.html); i = table.next - 1; continue }
    const h = raw.match(HEADING)
    const li = raw.match(LIST_ITEM)
    if (h) { flushPara(); flushList(); out.push(`<h${h[1].length + 2}>${inline(h[2], o)}</h${h[1].length + 2}>`) }
    else if (li) {
      flushPara()
      const tag = /\d/.test(li[1]) ? "ol" : "ul"
      if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] } }
      list.items.push(li[2])
    } else if (/^\s{2,}\S/.test(raw) && list) list.items[list.items.length - 1] += " " + raw.trim()
    else if (!raw.trim()) { flushPara(); flushList() }
    else { flushList(); para.push(raw.trim()) }
  }
  flushPara(); flushList()
  return { frontmatter, html: dropEmptySections(out).join("") }
}

// Goal file templates ship headings that agents leave empty. A heading with no
// content before the next heading of the same or a higher level is dropped,
// working from the end so a parent whose children were all empty goes too.
// Only the view changes; the file keeps its headings.
function dropEmptySections(blocks: string[]): string[] {
  const level = (b: string) => (/^<h(\d)>/.exec(b) ? Number(/^<h(\d)>/.exec(b)![1]) : 0)
  const kept: string[] = []
  for (let i = blocks.length - 1; i >= 0; i--) {
    const l = level(blocks[i])
    const next = kept[0]
    if (l && (!next || (level(next) && level(next) <= l))) continue
    kept.unshift(blocks[i])
  }
  return kept
}
