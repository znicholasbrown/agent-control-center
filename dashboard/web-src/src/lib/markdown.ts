// A small Markdown renderer for handoff files and chat messages. It escapes
// all text first and allows only http(s) links, so its output is safe for
// v-html. Links open in a new tab; a bare http(s) URL becomes a link too.
// With fileLinks, a link to a path, and a code span that looks like a path
// (it has a "/" and a file name with an extension, optionally ":line"),
// become file links: <a data-file="path" role="button" tabindex="0">. The page
// that shows the HTML handles their clicks (the chat opens the file).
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
  for (const raw of text.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    if (code) {
      if (raw.startsWith("```")) { out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`); code = null } else code.push(raw)
      continue
    }
    if (raw.startsWith("```")) { flushPara(); flushList(); code = []; continue }
    const h = raw.match(/^(#{1,3})\s+(.*)/)
    const li = raw.match(/^\s*([-*]|\d+\.)\s+(.*)/)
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

// Handoff templates ship headings that agents leave empty. A heading with no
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
