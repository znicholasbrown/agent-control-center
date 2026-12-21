// A small Markdown renderer for goal file files. It escapes all text first and
// allows only http(s) links, so its output is safe for v-html.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

function inline(s: string) {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
}

export function renderMarkdown(text: string): { frontmatter: string; html: string } {
  let frontmatter = ""
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/)
  if (m) { frontmatter = m[1]; text = text.slice(m[0].length) }
  const out: string[] = []
  let list: { tag: "ul" | "ol"; items: string[] } | null = null
  let para: string[] = []
  let code: string[] | null = null
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = [] } }
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`); list = null } }
  for (const raw of text.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    if (code) {
      if (raw.startsWith("```")) { out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`); code = null } else code.push(raw)
      continue
    }
    if (raw.startsWith("```")) { flushPara(); flushList(); code = []; continue }
    const h = raw.match(/^(#{1,3})\s+(.*)/)
    const li = raw.match(/^\s*([-*]|\d+\.)\s+(.*)/)
    if (h) { flushPara(); flushList(); out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`) }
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
