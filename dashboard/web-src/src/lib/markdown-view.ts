// The file view's Markdown renderer (FileView.vue). markdown-it with raw HTML
// off, so a file cannot inject markup; links and images are kept only for
// http: and https: URLs. A leading YAML frontmatter block is taken out of the
// text, and its top-level scalars come back for the tag row. Agent replies and
// the goal file sheet keep the small renderer in markdown.ts.
// Pure, so the unit tests import it without the page (tests/web-chat.test.ts).
import MarkdownIt from "markdown-it"

const md = new MarkdownIt({ html: false, linkify: true })
md.validateLink = (url: string) => /^https?:/i.test(url.trim())

// Links open in a new tab and do not pass the page to the target.
const linkOpen = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet("target", "_blank")
  tokens[idx].attrSet("rel", "noopener noreferrer")
  return linkOpen(tokens, idx, options, env, self)
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const SCALAR = /^([A-Za-z_][\w.-]*):[ \t]*(.*?)[ \t]*$/

/** The frontmatter's top-level `key: value` lines; lists, maps, and block scalars are left out. */
function scalars(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of block.split(/\r?\n/)) {
    const m = SCALAR.exec(line)
    if (!m) continue
    let v = m[2].replace(/\s+#.*$/, "")
    if (!v || v === "|" || v === ">" || /^[|>][-+]?$/.test(v)) continue
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

export function renderDoc(text: string): { frontmatter: Record<string, string>; html: string } {
  const m = FRONTMATTER.exec(text)
  return {
    frontmatter: m ? scalars(m[1]) : {},
    html: md.render(m ? text.slice(m[0].length) : text),
  }
}
