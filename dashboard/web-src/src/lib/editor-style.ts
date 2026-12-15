// The editor's highlight style: CodeMirror's default style with two changes.
// Headings stay bold but lose the underline, and links lose theirs: in a
// Markdown file every heading and link was underlined, which read as noise.
// The default's fixed colors are dark and unreadable on the dark theme, so
// each becomes an app color that has a light and a dark value (style.css).
// FileView imports this module with CodeMirror, in the same lazy chunk.
import { defaultHighlightStyle, HighlightStyle, syntaxHighlighting } from "@codemirror/language"

const COLOR: Record<string, string> = {
  "#404740": "var(--muted-foreground)",
  "#708": "var(--project-violet)",
  "#219": "var(--project-blue)",
  "#164": "var(--project-green)",
  "#a11": "var(--project-red)",
  "#e40": "var(--project-orange)",
  "#00f": "var(--project-blue)",
  "#30a": "var(--project-indigo)",
  "#085": "var(--project-teal)",
  "#167": "var(--project-cyan)",
  "#256": "var(--project-teal)",
  "#00c": "var(--project-blue)",
  "#940": "var(--project-amber)",
  "#f00": "var(--destructive)",
}

// Only the link and heading specs of the default style set an underline.
const specs = defaultHighlightStyle.specs.map(({ textDecoration, color, ...rest }) => ({
  ...rest,
  ...(textDecoration && textDecoration !== "underline" ? { textDecoration } : {}),
  ...(typeof color === "string" ? { color: COLOR[color] ?? color } : {}),
}))

export const editorHighlight = syntaxHighlighting(HighlightStyle.define(specs))
