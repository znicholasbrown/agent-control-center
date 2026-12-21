// The filter query in ?q: GitHub-style qualifiers plus free text.
//
//   project:<slug>   repo:<name>   is:<state>   has:<thing>   no:<thing>
//   updated:<7d      updated:>30d  (units h, d, w; a bare 7d means <7d)
//
// A leading "-" excludes ("-is:merged", "-draft"). Repeating project:, repo:,
// or is: matches any of the values. Every other part must match.
// Pure functions only: no Vue, so tests/web-query.test.ts can run them in Node.

export type Key = "project" | "repo" | "is" | "has" | "no" | "updated"
export const KEYS: Key[] = ["project", "repo", "is", "has", "no", "updated"]
const ANY_OF: Key[] = ["project", "repo", "is"]

/** One part of the query. key null: a free-text word. */
export interface Token { key: Key | null; value: string; neg: boolean }

/** What a filter can test about one item. */
export interface Facts {
  project: string[]
  repo: string[]
  is: string[]
  has: string[]
  updated: string | null
  text: unknown[]
}

/** One kind of item a page lists, and the is: and has: values it knows (value → description). */
export interface Kind { name: string; is: Record<string, string>; has: Record<string, string> }

/** The kinds a page lists. scoped: the page is one project, so project: does not apply. */
export interface Page { kinds: Kind[]; scoped?: boolean }

// ---- text ------------------------------------------------------------------

/** Split on spaces; double quotes keep spaces inside one word. */
function words(q: string): string[] {
  return [...q.matchAll(/(?:[^\s"]+|"[^"]*"?)+/g)].map((m) => m[0])
}
const unquote = (s: string) => s.replace(/"/g, "")
const quote = (s: string) => (/[\s"]/.test(s) || s === "" ? `"${s.replace(/"/g, "")}"` : s)

/** A word as a qualifier, or null when it is free text or has no value yet. */
export function qualifier(word: string): Token | null {
  const m = /^(-?)([a-z]+):(.+)$/i.exec(word)
  if (!m || !KEYS.includes(m[2].toLowerCase() as Key)) return null
  const value = unquote(m[3])
  return value ? { key: m[2].toLowerCase() as Key, value, neg: m[1] === "-" } : null
}

export function parse(q: string): Token[] {
  return words(q).map((w) => {
    const t = qualifier(w)
    if (t) return t
    const neg = w.length > 1 && w.startsWith("-")
    return { key: null, value: unquote(neg ? w.slice(1) : w), neg }
  }).filter((t) => t.value)
}

export const format = (t: Token) => `${t.neg ? "-" : ""}${t.key ? `${t.key}:` : ""}${quote(t.value)}`

/** Qualifiers first, then free text, so the URL reads the same however it was typed. */
export function serialize(tokens: Token[]): string {
  return [...tokens.filter((t) => t.key), ...tokens.filter((t) => !t.key)].map(format).join(" ")
}

const same = (a: Token, b: Token) => a.key === b.key && a.neg === b.neg && a.value.toLowerCase() === b.value.toLowerCase()

/** Add a token, unless the query has it already. */
export function addToken(tokens: Token[], t: Token): Token[] {
  return tokens.some((x) => same(x, t)) ? tokens : [...tokens, t]
}

/** The query with its project: parts replaced by one project, or removed (null). */
export function setProject(q: string, slug: string | null): string {
  const rest = parse(q).filter((t) => t.key !== "project")
  return serialize(slug ? [{ key: "project", value: slug, neg: false }, ...rest] : rest)
}

// ---- matching --------------------------------------------------------------

/** updated:<7d → seconds and direction; null when the value does not parse. */
export function age(value: string): { op: "<" | ">"; seconds: number } | null {
  const m = /^([<>]?)(\d+)([hdw])$/i.exec(value)
  if (!m) return null
  const unit = { h: 3600, d: 86400, w: 7 * 86400 }[m[3].toLowerCase() as "h" | "d" | "w"]
  return { op: m[1] === ">" ? ">" : "<", seconds: Number(m[2]) * unit }
}

/** Whether a token can say anything about one kind of item. */
export function appliesTo(t: Token, kind: Kind, page: Page): boolean {
  switch (t.key) {
    case null: case "repo": return true
    case "project": return !page.scoped
    case "updated": return !!age(t.value)
    case "is": return t.value.toLowerCase() in kind.is
    case "has": case "no": return t.value.toLowerCase() in kind.has
  }
}

/** Whether a token does anything on a page. Tokens that do not are shown as unused and ignored. */
export const usedOn = (t: Token, page: Page) => page.kinds.some((k) => appliesTo(t, k, page))

const lower = (xs: string[]) => xs.map((x) => x.toLowerCase())

function hit(t: Token, f: Facts, now: number): boolean {
  const v = t.value.toLowerCase()
  switch (t.key) {
    case null: return f.text.some((x) => x != null && String(x).toLowerCase().includes(v))
    case "project": return lower(f.project).includes(v)
    case "repo": return lower(f.repo).includes(v)
    case "is": return lower(f.is).includes(v)
    case "has": return lower(f.has).includes(v)
    case "no": return !lower(f.has).includes(v)
    case "updated": {
      const a = age(t.value)
      if (!a || !f.updated) return false
      const since = (now - Date.parse(f.updated)) / 1000
      return a.op === "<" ? since < a.seconds : since > a.seconds
    }
  }
}

/**
 * Whether an item matches the query. A positive token that applies to another
 * kind on the page, but not to this one, hides this item: "is:working" on a
 * page of goals and sessions shows only working sessions.
 */
export function matchItem(tokens: Token[], f: Facts, kind: Kind, page: Page, now = Date.now()): boolean {
  const anyOf = new Map<Key, boolean>()
  for (const t of tokens) {
    if (!usedOn(t, page)) continue
    if (!appliesTo(t, kind, page)) {
      if (t.neg) continue
      return false
    }
    const h = hit(t, f, now)
    if (t.neg) { if (h) return false; continue }
    if (t.key && ANY_OF.includes(t.key)) anyOf.set(t.key, (anyOf.get(t.key) ?? false) || h)
    else if (!h) return false
  }
  return [...anyOf.values()].every(Boolean)
}

// ---- suggestions -----------------------------------------------------------

export interface Suggestion {
  /** the text the suggestion puts in the field; ends in ":" when a value comes next */
  insert: string
  note: string
  count?: number
  inQuery?: boolean
}
export interface Section { title: string; items: Suggestion[] }
export interface Item { facts: Facts; kind: Kind }

const DESCRIBE: Record<Key, string> = {
  project: "a project",
  repo: "a repo",
  is: "a state",
  has: "has a link or a value",
  no: "has no link or value",
  updated: "last activity, such as <7d or >30d",
}
const AGES: [string, string][] = [["<1d", "in the past day"], ["<7d", "in the past 7 days"], [">30d", "more than 30 days ago"]]
const LIMIT = 8

/**
 * The menu for the word being typed (draft). Counts say how many items would
 * match with the suggestion added in place of the same qualifier's values.
 * name: a readable name for a value, such as a project's title.
 * match: whether an item passes a query, for a list with rules beyond the query.
 */
export function suggest<I extends Item>(
  draft: string, tokens: Token[], items: I[], page: Page, now = Date.now(),
  name: (key: Key, value: string) => string | undefined = () => undefined,
  match: (q: Token[], i: I) => boolean = (q, i) => matchItem(q, i.facts, i.kind, page, now),
): Section[] {
  const neg = draft.startsWith("-")
  const body = neg ? draft.slice(1) : draft
  const m = /^([a-z]+):(.*)$/i.exec(body)
  const key = m && KEYS.includes(m[1].toLowerCase() as Key) ? (m[1].toLowerCase() as Key) : null

  const keys = KEYS.filter((k) => k !== "project" || !page.scoped)
  if (!key) {
    const prefix = body.toLowerCase()
    const sections: Section[] = []
    if (prefix) {
      const found = keys.flatMap((k) => values(k).filter((s) => s.value.toLowerCase().includes(prefix)))
      if (found.length) sections.push({ title: "Matching values", items: found.slice(0, LIMIT).map((s) => s.suggestion) })
    }
    const ks = keys.filter((k) => k.startsWith(prefix))
    if (ks.length) sections.push({ title: "Qualifiers", items: ks.map((k) => ({ insert: `${neg ? "-" : ""}${k}:`, note: DESCRIBE[k] })) })
    return sections
  }
  const prefix = (m?.[2] ?? "").toLowerCase()
  const found = values(key).filter((s) => s.value.toLowerCase().includes(prefix))
  return found.length ? [{ title: TITLE[key], items: found.slice(0, 50).map((s) => s.suggestion) }] : []

  function values(k: Key): { value: string; suggestion: Suggestion }[] {
    const others = tokens.filter((t) => t.key !== k || t.neg)
    const count = (value: string) => {
      const t: Token = { key: k, value, neg }
      const q = [...others, t]
      return items.filter((i) => match(q, i)).length
    }
    let vals: [string, string][]
    if (k === "is" || k === "has" || k === "no") {
      const seen = new Map<string, string>()
      for (const kind of page.kinds) for (const [v, d] of Object.entries(k === "is" ? kind.is : kind.has)) if (!seen.has(v)) seen.set(v, d)
      vals = [...seen.entries()].map(([v, d]) => [v, k === "no" ? `no ${d.replace(/^has (an? )?/, "")}` : d])
    } else if (k === "updated") {
      vals = AGES
    } else {
      const all = new Set<string>()
      for (const i of items) for (const v of k === "project" ? i.facts.project : i.facts.repo) all.add(v)
      vals = [...all].sort().map((v) => [v, name(k, v) ?? ""])
    }
    return vals
      .map(([value, note]) => {
        const inQuery = tokens.some((t) => same(t, { key: k, value, neg }))
        return { value, suggestion: { insert: format({ key: k, value, neg }), note: inQuery ? "already in the query" : note, count: count(value), inQuery } }
      })
      .filter((s) => s.suggestion.count || s.suggestion.inQuery || k === "updated")
      .sort((a, b) => (k === "project" || k === "repo" ? (b.suggestion.count ?? 0) - (a.suggestion.count ?? 0) : 0))
  }
}

const TITLE: Record<Key, string> = {
  project: "Projects", repo: "Repos", is: "States", has: "Has", no: "Has no", updated: "Last activity",
}
