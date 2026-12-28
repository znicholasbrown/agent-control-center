// Questions an agent asks with choices, and your answer. The answer goes to the
// agent as a normal message, so every agent CLI and a terminal can read it; the
// page reads the same text back to mark what you picked. Pure, for the unit tests.
import type { SessionLog } from "./chat"
import type { ChatItem, Question } from "./types"

/** Your answer to one question: the labels you picked, and your own text. */
export interface Answer { picks: string[]; other: string }

const NONE = "No answer"
const quote = (q: Question) => q.question.split("\n").map((l) => `> ${l}`).join("\n")

const empty = (a: Answer | undefined) => !a || (!a.picks.length && !a.other.trim())

/** The message for your answers: each question quoted, a "- " line for each pick, then your own text. */
export function answerText(questions: Question[], answers: Answer[]): string {
  return questions.map((q, i) => {
    const a = answers[i] ?? { picks: [], other: "" }
    if (empty(a)) return `${quote(q)}\n${NONE}`
    return [quote(q), ...a.picks.map((p) => `- ${p}`), ...(a.other.trim() ? [a.other.trim()] : [])].join("\n")
  }).join("\n\n")
}

/** The answers that a message holds, one for each question; null when it is not an answerText for them. */
export function readAnswers(text: string, questions: Question[]): Answer[] | null {
  if (!questions.length) return null
  const out: Answer[] = []
  let rest = text
  for (const [i, q] of questions.entries()) {
    const head = quote(q)
    if (rest !== head && !rest.startsWith(`${head}\n`)) return null
    rest = rest.slice(head.length)
    const next = questions[i + 1]
    const end = next ? rest.indexOf(`\n\n${quote(next)}`) : rest.length
    if (end < 0) return null
    const lines = rest.slice(1, end).split("\n")
    rest = rest.slice(end + 2)
    const picks: string[] = []
    while (lines[0]?.startsWith("- ") && q.choices.some((c) => c.label === lines[0].slice(2))) picks.push(lines.shift()!.slice(2))
    const other = lines.join("\n").trim()
    out.push({ picks, other: !picks.length && other === NONE ? "" : other })
  }
  return out
}

/** The message without its quoted lines: for an answer, what you picked and wrote. */
export const withoutQuotes = (text: string): string => text.split("\n").filter((l) => !l.startsWith(">")).join("\n")

export const isAnswered = (a: Answer | undefined): boolean => !empty(a)

/** The question with no answer to show after question `from`: the next one, then from the first; not one in `skip`. null: none. */
export function nextUnanswered(from: number, answers: Answer[], skip: ReadonlySet<number> = new Set()): number | null {
  for (let i = 1; i < answers.length; i++) {
    const at = (from + i) % answers.length
    if (!skip.has(at) && empty(answers[at])) return at
  }
  return null
}

/** Picks a choice, or takes the pick back. A question with one answer keeps only the newest pick; several stay in the question's order. */
export function togglePick(q: Question, picks: string[], label: string): string[] {
  if (picks.includes(label)) return picks.filter((p) => p !== label)
  return q.multi ? q.choices.map((c) => c.label).filter((l) => l === label || picks.includes(l)) : [label]
}

/** The questions in a log that no message came after, in order: they wait for your answer. */
export function openQuestions(items: ChatItem[]): Question[] {
  return items.slice(items.map((i) => i.type).lastIndexOf("user") + 1).flatMap((i) => (i.type === "question" ? i.questions : []))
}

/** Questions that the message box shows. `sent`: the answer that an undo took back, so the log has it already. */
export interface Asked { id: string; agent: string; questions: Question[]; sent?: string }

/** The questions that wait in the agent's sessions; null while a turn runs (its end can still add one). */
export function askedBy(sessions: SessionLog[], agent: string): Asked | null {
  for (const s of [...sessions].reverse()) {
    if (s.meta.agent !== agent || s.running) continue
    const questions = openQuestions(s.items)
    if (questions.length) return { id: `${s.meta.dispatch_id}:${s.items.filter((i) => i.type === "user").length}`, agent, questions }
  }
  return null
}

/** The answer that an undo took back is still the agent's newest message, so its questions can show again. */
export function takenBack(asked: Asked, sessions: SessionLog[]): boolean {
  if (!asked.sent) return false
  const sent = asked.sent.trimEnd()
  // The server can add attachment paths after the text, so compare the start.
  return sessions.some((s) => {
    const newest = [...s.items].reverse().find((i) => i.type === "user")
    return s.meta.agent === asked.agent && !s.running && newest?.type === "user" && newest.text.startsWith(sent)
  })
}

/** For each message that answers questions, by turn key: those questions and the answers in it. `turns` in time order. */
export function answersByTurn(turns: { key: string; dispatchId: string; text: string; questions: Question[] }[]): Map<string, { questions: Question[]; answers: Answer[] }> {
  const asked = new Map<string, Question[]>()
  const out = new Map<string, { questions: Question[]; answers: Answer[] }>()
  for (const t of turns) {
    const questions = asked.get(t.dispatchId)
    const answers = questions && readAnswers(t.text, questions)
    if (questions && answers) out.set(t.key, { questions, answers })
    if (t.questions.length) asked.set(t.dispatchId, t.questions)
  }
  return out
}
