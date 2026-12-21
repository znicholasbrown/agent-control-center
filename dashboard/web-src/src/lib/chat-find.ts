// Chat search (components/app/ChatSearch.vue, board T11): its open state,
// its query, the words the server found in chat messages, and the results.
// The query stays while the page is open, so the search opens again as it was.
// The kinds and the pure helpers are in lib/chat-search.ts.
import { computed, reactive, ref, shallowRef, watch } from "vue"
import { watchDebounced } from "@vueuse/core"
import { glyphOf, tabsState } from "./last-seen"
import { matchItem, parse, suggest, type Facts, type Item, type Key, type Kind } from "./query"
import { chats, getJSON, goals, now, projectName, sessions } from "./store"
import { sessionTitle } from "./sessions"
import { CHAT, SEARCH_PAGE, SEARCH_SESSION, chatFacts, excerptOf, freeWords, sessionFacts, sessionTexts, wantedWords } from "./chat-search"
import type { FilterField } from "./filters"
import type { ChatSummary, Session } from "./types"

export const chatSearchOpen = ref(false)
const query = ref("")
const tokens = computed(() => parse(query.value))

interface Found { words: string[]; excerpt: string }
/** Chat id to the words its messages contain, for the words of the last lookup. */
const found = shallowRef(new Map<string, Found>())

const goalById = computed(() => new Map(goals.value.map((t) => [t.id, t])))
/** The repos of a chat's goals: each goal's repo: key and the repo of each of its worktrees. */
function chatRepos(c: ChatSummary): string[] {
  const out = new Set<string>()
  for (const id of c.goals) {
    const t = goalById.value.get(id)
    if (!t) continue
    if (t.repo) out.add(t.repo)
    for (const w of t.worktree_ids ?? []) out.add(w.split("/")[1])
  }
  return [...out]
}

/** A chat's filter facts on this browser; found: the words its messages contain. */
export function chatFactsHere(c: ChatSummary, words: string[] = []): Facts {
  return chatFacts(c, { glyph: glyphOf(c), open: tabsState.value.open.includes(c.id), repos: chatRepos(c), found: words })
}

// Look up the free-text words in chat messages while the search is open.
const lookup = computed(() => freeWords(tokens.value))
const chatsAt = computed(() => chats.value.map((c) => c.last_at).join())
watchDebounced([chatSearchOpen, lookup, chatsAt], async ([open, words]) => {
  if (!open) return
  if (!words.length) { found.value = new Map(); return }
  const q = words.map((w) => `w=${encodeURIComponent(w)}`).join("&")
  try {
    const r = await getJSON<{ hits: ({ id: string } & Found)[] }>(`/api/chat/find?${q}`)
    // A slower, older answer must not replace a newer one.
    if (lookup.value.join() === words.join()) found.value = new Map(r.hits.map((h) => [h.id, h]))
  } catch {
    // Titles still match; message text matches again with the next lookup.
  }
}, { debounce: 150, immediate: true })
watch(chatSearchOpen, (o) => { if (!o) found.value = new Map() })

/** The sessions that no chat stands for: terminal sessions, and dispatches from before chats. */
const looseSessions = computed(() => sessions.value.filter((s) => !s.dispatch?.chat_id))

type SearchItem = Item & ({ chat: ChatSummary; session?: never } | { session: Session; chat?: never })
const items = computed<SearchItem[]>(() => [
  ...chats.value.map((c) => ({ kind: CHAT, chat: c, facts: chatFactsHere(c, found.value.get(c.id)?.words) })),
  ...looseSessions.value.map((s) => ({ kind: SEARCH_SESSION, session: s, facts: sessionFacts(s) })),
])

export interface SearchResult {
  key: string
  chat: ChatSummary | null
  session: Session | null
  /** The text around the first wanted word; null without free text or when only the title matched. */
  excerpt: string | null
  at: string | null
}

const time = (at: string | null) => Date.parse(at ?? "") || 0

/** Every chat and session that matches the query, newest activity first. */
export const searchResults = computed<SearchResult[]>(() => {
  const want = wantedWords(tokens.value)
  return items.value
    .filter((i) => matchItem(tokens.value, i.facts, i.kind as Kind, SEARCH_PAGE, now.value))
    .map((i) => i.chat
      ? { key: `c:${i.chat.id}`, chat: i.chat, session: null, at: i.chat.last_at, excerpt: want.length ? found.value.get(i.chat.id)?.excerpt ?? null : null }
      : { key: `s:${i.session!.id}`, chat: null, session: i.session!, at: i.session!.last_activity, excerpt: excerptOf(sessionTexts(i.session!).filter((t) => t !== sessionTitle(i.session!)), want) })
    .sort((a, b) => time(b.at) - time(a.at))
})
export const searchWords = computed(() => wantedWords(tokens.value))

const valueName = (key: Key, value: string) => (key === "project" ? projectName(value) : undefined)
/** The search's filter field (components/app/QueryInput.vue). */
export const chatSearchFilter: FilterField = reactive({
  get query() { return query.value },
  set query(v: string) { query.value = v },
  get tokens() { return tokens.value },
  page: SEARCH_PAGE,
  suggest: (draft: string) => suggest(draft, tokens.value, items.value, SEARCH_PAGE, now.value, valueName),
})

/** Open the search, with a new query when one is given. */
export function openChatSearch(q?: string) {
  if (q !== undefined) query.value = q
  chatSearchOpen.value = true
}
