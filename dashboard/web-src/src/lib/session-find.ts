// Session search (components/app/SessionSearch.vue, board T11): its open state,
// its query, the words the server found in messages, and the results. The
// query stays while the page is open, so the search opens again as it was.
// The pure helpers are in lib/session-search.ts.
import { computed, reactive, ref, shallowRef, watch } from "vue"
import { watchDebounced } from "@vueuse/core"
import { goalsOf } from "./goal-state"
import { glyphOf, tabsState } from "./last-seen"
import { matchItem, parse, suggest, type Facts, type Item, type Key } from "./query"
import { getJSON, goals, now, projectName, sessions } from "./store"
import { rowsOf } from "./session-rows"
import { SEARCH_PAGE, SESSION, excerptOf, freeWords, rowTexts, sessionFacts, wantedWords } from "./session-search"
import type { FilterField } from "./filters"
import type { Session } from "./types"

export const sessionSearchOpen = ref(false)
const query = ref("")
const tokens = computed(() => parse(query.value))

interface Found { words: string[]; excerpt: string }
/** Session id to the words its messages contain, for the words of the last lookup. */
const found = shallowRef(new Map<string, Found>())

const goalById = computed(() => new Map(goals.value.map((t) => [t.id, t])))
/** The repos of a session's goals: each goal's repo: key and the repo of each of its worktrees. */
function goalRepos(ids: string[]): string[] {
  const out = new Set<string>()
  for (const id of ids) {
    const t = goalById.value.get(id)
    if (!t) continue
    if (t.repo) out.add(t.repo)
    for (const w of t.worktree_ids ?? []) out.add(w.split("/")[1])
  }
  return [...out]
}

/** A session's filter facts on this browser; found: the words its messages contain. */
export function sessionFactsHere(c: Session, found: string[] = []): Facts {
  const ids = goalsOf(c)
  return sessionFacts(c, { glyph: glyphOf(c), open: tabsState.value.open.includes(c.id), goals: ids, repos: goalRepos(ids), rows: rowsOf(c.id), found })
}

// Look up the free-text words in session messages while the search is open.
const lookup = computed(() => freeWords(tokens.value))
const sessionsAt = computed(() => sessions.value.map((c) => c.last_at).join())
watchDebounced([sessionSearchOpen, lookup, sessionsAt], async ([open, words]) => {
  if (!open) return
  if (!words.length) { found.value = new Map(); return }
  const q = words.map((w) => `w=${encodeURIComponent(w)}`).join("&")
  try {
    const r = await getJSON<{ hits: ({ id: string } & Found)[] }>(`/api/session/find?${q}`)
    // A slower, older answer must not replace a newer one.
    if (lookup.value.join() === words.join()) found.value = new Map(r.hits.map((h) => [h.id, h]))
  } catch {
    // Titles still match; message text matches again with the next lookup.
  }
}, { debounce: 150, immediate: true })
watch(sessionSearchOpen, (o) => { if (!o) found.value = new Map() })

type SearchItem = Item & { session: Session }
const items = computed<SearchItem[]>(() =>
  sessions.value.map((c) => ({ kind: SESSION, session: c, facts: sessionFactsHere(c, found.value.get(c.id)?.words) })))

export interface SearchResult {
  session: Session
  /** The text around the first wanted word; null without free text or when only the title matched. */
  excerpt: string | null
}

const time = (at: string | null) => Date.parse(at ?? "") || 0

/** Every session that matches the query, newest activity first. */
export const searchResults = computed<SearchResult[]>(() => {
  const want = wantedWords(tokens.value)
  return items.value
    .filter((i) => matchItem(tokens.value, i.facts, SESSION, SEARCH_PAGE, now.value))
    .map(({ session: c }) => ({
      session: c,
      excerpt: want.length ? found.value.get(c.id)?.excerpt ?? excerptOf(rowsOf(c.id).flatMap(rowTexts).filter((t) => t !== c.title), want) : null,
    }))
    .sort((a, b) => time(b.session.last_at) - time(a.session.last_at))
})
export const searchWords = computed(() => wantedWords(tokens.value))

const valueName = (key: Key, value: string) => (key === "project" ? projectName(value) : undefined)
/** The search's filter field (components/app/QueryInput.vue). */
export const sessionSearchFilter: FilterField = reactive({
  get query() { return query.value },
  set query(v: string) { query.value = v },
  get tokens() { return tokens.value },
  page: SEARCH_PAGE,
  suggest: (draft: string) => suggest(draft, tokens.value, items.value, SEARCH_PAGE, now.value, valueName),
})

/** Open the search, with a new query when one is given. */
export function openSessionSearch(q?: string) {
  if (q !== undefined) query.value = q
  sessionSearchOpen.value = true
}
