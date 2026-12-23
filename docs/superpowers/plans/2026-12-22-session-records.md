# Session Records Implementation Plan (plan 2 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record which worktrees each session wrote to, when its log last moved, and what its subagents did; show worktree shapes and the stuck alert on the Queue card; keep the last snooze choice on the server.

**Architecture:** One new server module reads each Claude transcript (and its `subagents/*.jsonl` files) incrementally, by byte offset, and keeps a small index per harness session in `.state/session-index/<id>.json`: the files it wrote, the time of its last log item, and its subagent records. The scanner reads the indexes into the snapshot. The page orders worktree shapes by stage and computes "stuck" from the last log item time and the session state. Codex sessions get empty records (spec 10.7).

**Tech Stack:** Node 26 TypeScript server with type stripping (`dashboard/server`), node:test (`tests/*.test.ts` run by `tests/*.test.sh`), bash CLI tests, Vue 3 + shadcn-vue + reka-ui + Tailwind 4 page (`dashboard/web-src`), `gh` CLI for pull requests.

**Spec:** `docs/superpowers/specs/2026-12-22-queue-and-focus-design.md`, sections 8, 10.2, 10.3, 10.5, 10.7, and the snooze preference in 6.3 and 10.1. Plan 1 (`docs/superpowers/plans/2026-12-22-queue.md`) is built through `a57b960`.

## Global Constraints

- Goal membership (spec 10.2): "a goal's sessions are the sessions attached to the goal. A goal's worktrees are its own `worktrees:` list plus every worktree its sessions wrote to, in any project. The worktree shapes on a session card are the worktrees that session wrote to."
- Writes come "from the file paths of its tool calls (writes and edits, and shell commands that write inside a worktree)". Worktrees named `main` are never write targets (read-only reference checkouts).
- Stuck (spec 10.3): "working and has had no new log item for 10 minutes or more". "Working" comes from the assembled session state (hook state, process liveness, dispatch lock), never from the last log item alone. An ended, lost, waiting, or idle session is never stuck.
- Worktree order (spec 8.2): "PRs with review comments without a reply first, then local changes, pushed, PR open, closed, and merged always last. A merged branch with commits not pushed counts as local changes."
- Stuck alert copy: tooltip "No update for N min". Popover lists each worktree's repo and branch name and its stage in words, with PR numbers.
- Subagent records (spec 10.5): start, end, state, and result; "an id that pairs start and result, and the full result text or a path to it".
- Claude first (spec 10.7): Codex sessions get no writes and no subagents; the page shows nothing for them, never an error.
- The scan must stay fast: transcripts are read incrementally by byte offset; a full re-read happens only when a file shrinks or is replaced.
- Copy rules: no em-dashes, US spelling, literal words, no new words beyond those named here; every icon that replaces words has a tooltip with the words; tooltips and popovers use the light app theme; state colors stay bright.
- In `.vue` files, type-only imports use `import type`.
- A change to the snapshot's shape bumps `CACHE_KEY` in `dashboard/web-src/src/lib/store.ts` (`acc.snapshot.v4` to `acc.snapshot.v5`).
- Do not stage or commit; the controller commits after review. No servers on port 7480; visual checks use the sandbox center (`.tmp/sandbox-center`, port 7491) as in plan 1.

## Review Focus

1. A transcript that shrinks or is replaced (offset past its size, or a new inode): the index starts over from byte 0 and does not double-count. Task 2 tests it.
2. A transcript whose last line is still being written (no trailing newline): the partial line is not consumed; it is read whole on the next pass. Task 2 tests it.
3. A write path given relative to the tool call's `cwd`, or through a symlinked folder: it resolves to the same worktree as the absolute real path. Task 1 and Task 4 test it.
4. An ended or lost session whose last log item is old: never stuck. A session that waits: never stuck. Task 6 tests it.
5. A background subagent: its launch acknowledgement is not its end; it ends when its result arrives. A subagent with no result when the session ends shows state "unknown", not "running" forever. Task 3 tests it.
6. No `gh`, or offline: review comment counts are null and the shapes still render with their other stages. Task 5 tests it.

---

### Task 1: Which shell commands write, and where

**Files:**
- Create: `dashboard/server/shell-writes.ts`
- Test: `tests/server-unit.test.ts` (new `describe("shellWriteTargets")` block)

**Interfaces:**
- Produces: `shellWriteTargets(command: string, cwd: string): string[]`: absolute paths (resolved against `cwd`, and against the directory of a leading `cd <dir> &&` or `git -C <dir>`) that the command writes. Pure: no file system access (Task 4 resolves real paths).

Rules (port the write forms from `bin/guard-path.sh` lines ~115 to 175, which classify shell writes for the guard; do not import from it):
- Redirect targets (`>`, `>>`, `&>`, `2>`; not `>/dev/null` or `2>&1`).
- Target operands of `rm`, `mv`, `cp`, `tee`, `touch`, `mkdir`, `rmdir`, `ln`, `chmod`, `install`, `rsync` (last operand for `cp`, `mv`, `rsync`, `install`, `ln`; every operand for the rest).
- `sed -i` and `perl -i` file operands.
- `git` with a writing subcommand (`commit`, `add`, `rm`, `mv`, `checkout`, `switch`, `restore`, `reset`, `merge`, `rebase`, `cherry-pick`, `revert`, `stash`, `apply`, `am`, `pull`): the target is the working directory (`-C <dir>`, or the `cd` directory, or `cwd`).
- `npm`, `pnpm`, `yarn`, `bun` with `install`, `add`, `ci`, `remove`: not a write (dependency folders are disposable).
- Commands joined by `&&`, `;`, `||`, `|`: each part is checked; a `cd <dir>` part changes the directory for the parts after it.
- Unparseable input: return `[]`.

- [ ] **Step 1: Write the failing tests.** Each case is one `it`:
  - `shellWriteTargets("echo hi > notes.txt", "/w")` deep-equals `["/w/notes.txt"]`
  - `shellWriteTargets("ls > /dev/null 2>&1", "/w")` deep-equals `[]`
  - `shellWriteTargets("cd /a/b && git commit -m x", "/w")` deep-equals `["/a/b"]`
  - `shellWriteTargets("git -C ../r status", "/w/x")` deep-equals `[]`
  - `shellWriteTargets("git -C ../r add .", "/w/x")` deep-equals `["/w/r"]`
  - `shellWriteTargets("sed -i '' 's/a/b/' src/a.ts src/b.ts", "/w")` deep-equals `["/w/src/a.ts", "/w/src/b.ts"]`
  - `shellWriteTargets("cp a.txt /t/dir/", "/w")` deep-equals `["/t/dir/"]` (trailing slash kept; Task 4 resolves)
  - `shellWriteTargets("npm install && rm -rf dist", "/w")` deep-equals `["/w/dist"]`
  - `shellWriteTargets("cat a | tee -a log/out.txt", "/w")` deep-equals `["/w/log/out.txt"]`
  - `shellWriteTargets("echo 'unterminated", "/w")` deep-equals `[]`
- [ ] **Step 2: Run them and see them fail.** Run: `tests/server-unit.test.sh`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `shellWriteTargets` with a small tokenizer that honors single and double quotes and backslashes.
- [ ] **Step 4: Run them and see them pass.** Run: `tests/server-unit.test.sh; echo exit=$?`. Expected: `exit=0`.
- [ ] **Step 5: Ready for review.** Do not commit.

### Task 2: The transcript index (writes and the last log item)

**Files:**
- Create: `dashboard/server/transcript-index.ts`
- Modify: `dashboard/server/scan.ts` (refresh the index for each Claude harness session during the scan), `dashboard/server/chat-transcript.ts` (export the transcript path locator it uses, if private)
- Test: `tests/server-unit.test.ts` (new `describe("transcript index")` block), fixture `tests/fixtures/transcripts/claude-writes.jsonl`

**Interfaces:**
- Consumes: `shellWriteTargets` (Task 1).
- Produces:
  - `interface SessionIndex { v: 1; files: Record<string, { ino: number; offset: number }>; last_item_at: string | null; writes: Record<string, { count: number; last_at: string }>; subagents: SubagentRecord[] }` (`writes` keys are absolute paths, unresolved; `SubagentRecord` is defined in Task 3; this task writes `subagents: []`).
  - `refreshIndex(root: string, harnessId: string, files: string[]): SessionIndex`: reads each file from its stored offset to the last complete line, updates the index, saves it to `.state/session-index/<harnessId>.json` (tmp file and rename), returns it. `files` is the session transcript plus every `<session-dir>/subagents/*.jsonl` (writes by subagents count for the session).
  - `readIndex(root: string, harnessId: string): SessionIndex | null`.

Rules:
- A write is a `tool_use` named `Write`, `Edit`, `MultiEdit`, or `NotebookEdit` (path from `file_path` or `notebook_path`, relative paths resolved against the entry's `cwd`), or `Bash` (paths from `shellWriteTargets(input.command, entry.cwd)`).
- `last_item_at` is the newest `timestamp` of any entry in any of the files.
- A file whose size is below its stored offset, or whose inode changed, is read again from 0, and the writes it added are recounted from scratch (keep per-file write counts so one file can be reset alone).
- Codex harness sessions are skipped (no index).
- The scan refreshes an index only when a file's size or mtime changed since the last pass (keep an in-memory map), so an idle center reads no transcripts.
- Indexes of harness sessions whose records were pruned are deleted in the same pass that prunes records (`bin/adapters/session-record.sh` prunes after 30 days; delete index files older than 30 days with no record).

The fixture is synthetic: write it by hand in the shape of real Claude Code transcript lines (`type`, `timestamp`, `cwd`, `message.content[]` with `tool_use` `{id, name, input}` and `tool_result` `{tool_use_id, content, is_error}`). Check the shape against one real transcript under `~/.claude/projects/` first and note the file you checked in the report; never copy real text into the fixture.

- [ ] **Step 1: Write the failing tests:**
  - "collects Write, Edit and Bash targets": after `refreshIndex` on the fixture, `Object.keys(idx.writes)` equals the expected absolute paths and their counts.
  - "reads only complete lines": append half a line to a temp copy; refresh; `writes` unchanged and the stored offset ends at the last newline; append the rest; refresh; the write is counted once.
  - "starts over when a file shrinks": truncate the temp copy to its first line; refresh; `writes` equals that line's writes only.
  - "takes last_item_at from the newest entry" across the main file and one `subagents/agent-x.jsonl`.
  - "saves and reads back": `readIndex` deep-equals the returned index.
- [ ] **Step 2: Run them and see them fail.** Run: `tests/server-unit.test.sh`. Expected: FAIL.
- [ ] **Step 3: Implement** the module and the scan hook.
- [ ] **Step 4: Run all server checks.** Run: `for t in tests/server-unit.test.sh tests/chat.test.sh tests/status.test.sh tests/dashboard.test.sh; do $t >/dev/null 2>&1; echo "$t $?"; done`. Expected: every line ends in 0.
- [ ] **Step 5: Measure the scan.** On the sandbox center (`.tmp/sandbox-center`; its `.state` came from the real center), time two snapshots: `curl -s -o /dev/null -w '%{time_total}\n' http://127.0.0.1:7491/api/state` after the first scan. Expected: the second is within 50 ms of the time before this task (measure that first). Record both numbers.
- [ ] **Step 6: Ready for review.** Do not commit.

### Task 3: Subagent records

**Files:**
- Modify: `dashboard/server/transcript-index.ts`, `dashboard/server/http.ts` (new route)
- Test: `tests/server-unit.test.ts`, fixture `tests/fixtures/transcripts/claude-subagents.jsonl` (plus a `subagents/` folder beside it if pairing needs those files)

**Interfaces:**
- Produces:
  - `interface SubagentRecord { id: string; description: string | null; type: string | null; background: boolean; started_at: string; ended_at: string | null; state: "running" | "done" | "failed" | "unknown"; result_chars: number | null }`
  - The full result text is saved to `.state/session-index/<harnessId>.subagents/<id>.txt`.
  - `GET /api/session/subagent?harness=<harnessId>&id=<subagent id>` returns `{ record: SubagentRecord, result: string | null }`; 404 when either is unknown.

Pairing: before writing code, open two or three real Claude Code transcripts under `~/.claude/projects/` that ran subagents (look for `tool_use` named `Agent` or `Task`, some with `run_in_background: true`) and find how a start links to its result: the `tool_use.id` to `tool_result.tool_use_id`, and for background subagents the later message that carries the result (a task notification or handback, and the `subagents/*.jsonl` file of the same agent). Record in the report which fields pair them and in how many of the starts in those transcripts the rule finds a result. Target: every start that has a result in the transcript is paired. Write the fixture by hand in those shapes; never copy real text.

Rules:
- `state`: `done` when a result arrived, `failed` when the result is an error, `running` while the session's harness row is working or waiting for it, `unknown` when the session ended (or its record is gone) with no result.
- For a background subagent, the immediate launch acknowledgement is not the result.

- [ ] **Step 1: Write the failing tests:** "pairs a foreground subagent", "pairs a background subagent with its later result", "marks an error result failed", "keeps the full result text" (a result longer than 120 characters reads back whole from the route's helper), "unknown when the session ended with no result".
- [ ] **Step 2: Run them and see them fail.** Run: `tests/server-unit.test.sh`. Expected: FAIL.
- [ ] **Step 3: Implement** pairing in the index pass and the route.
- [ ] **Step 4: Run the server checks** as in Task 2 Step 4. Expected: every line ends in 0.
- [ ] **Step 5: Ready for review.** Do not commit.

### Task 4: Worktrees in the snapshot

**Files:**
- Create: `dashboard/server/worktree-of.ts`
- Modify: `dashboard/server/scan.ts` (factor `where(cwd)` in `sessions()` onto `worktreeOf`; add the new fields), `dashboard/web-src/src/lib/types.ts`, `dashboard/web-src/src/lib/store.ts` (`CACHE_KEY` to `acc.snapshot.v5`)
- Test: `tests/server-unit.test.ts`, `tests/status.test.sh` or `tests/dashboard.test.sh` (whichever already asserts snapshot session fields)

**Interfaces:**
- Consumes: `readIndex` (Task 2).
- Produces:
  - `worktreeOf(path: string, worktrees: { id: string; path: string }[]): string | null`: the id of the worktree whose real path is the longest prefix of the real path of `path` (or of its nearest existing parent, for a deleted file); `null` for paths outside every worktree and for any `main` checkout.
  - `HarnessSession.last_item_at: string | null` and `HarnessSession.writes: { worktree_id: string; count: number; last_at: string }[]` (newest write first).
  - `Session.worktrees: string[]`: the union of its harness sessions' write worktree ids, newest write first.
  - `Goal.session_worktrees: string[]`: worktree ids that the goal's attached sessions wrote to and that are not already in `Goal.worktree_ids`.
  - `Session.last_item_at: string | null`: the newest of its harness sessions'.

- [ ] **Step 1: Write the failing tests:** `worktreeOf` with an absolute path, a symlinked parent (make a temp symlink), a deleted file inside a worktree, a path in `main` (null), a path outside (null); and a snapshot test: a fixture center with one session whose index writes into two worktrees shows both in `Session.worktrees`, and a goal attached to that session lists the one not in its own list in `session_worktrees`.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run all checks.** Run: `npm --prefix dashboard/web-src run typecheck; echo exit=$?` and the server checks as in Task 2 Step 4. Expected: all 0.
- [ ] **Step 5: Ready for review.** Do not commit.

### Task 5: Review comments without a reply

**Files:**
- Modify: `dashboard/server/scan.ts` (`PR_FIELDS`, `prsFor`, or a sibling query), `dashboard/web-src/src/lib/types.ts` (`PullRequest`)
- Test: `tests/server-unit.test.ts` (parse function), `tests/git-cache.test.ts` or `tests/dashboard.test.sh` (stub `gh`, as the existing PR tests do)

**Interfaces:**
- Produces: `PullRequest.unanswered: number | null`: for an open PR, the number of review threads that are not resolved and whose last comment is not by the PR author; `null` when unknown (no `gh`, an error, or not open). Pure helper `unansweredCount(threads: { isResolved: boolean; comments: { author: string | null }[] }[], prAuthor: string): number`.

Fetch with one GraphQL call per repo for its open PRs (`gh api graphql`, `reviewThreads(first: 100) { nodes { isResolved comments(last: 1) { nodes { author { login } } } } }` with the PR `author { login }`), on the same refresh cadence as the PR list. A failure leaves the previous value, or `null`.

- [ ] **Step 1: Write the failing tests:** `unansweredCount` with resolved, author-last, and reviewer-last threads (expect only reviewer-last unresolved to count); and the stubbed-`gh` snapshot test: an open PR gets its count; with `gh` failing, `unanswered` is `null` and the PR is still listed.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the checks** as in Task 4 Step 4. Expected: all 0.
- [ ] **Step 5: Ready for review.** Do not commit.

### Task 6: Shapes and the stuck alert on the Queue card

**Files:**
- Create: `dashboard/web-src/src/lib/worktree-stage.ts`, `dashboard/web-src/src/components/app/WorktreeShapes.vue`
- Modify: `dashboard/web-src/src/components/app/QueueCard.vue` (shapes at the right of the title row, where plan 1 left room; stuck alert on the running turn's status line), `dashboard/web-src/src/lib/queue.ts` (stuck helper)
- Test: `tests/web-queue.test.ts` (stuck), new `tests/web-worktree.test.ts` and `tests/web-worktree.test.sh` (stage and order)

**Interfaces:**
- Consumes: `Session.worktrees`, `Session.last_item_at` (Task 4), `PullRequest.unanswered` (Task 5), the snapshot's worktrees and PRs, and the existing stage words (`STAGE_LABEL` in `lib/goal-list.ts`, `trackModel` in `lib/format.ts`; reuse their words, do not invent new ones).
- Produces:
  - `type Stage = "comments" | "local" | "pushed" | "open" | "closed" | "merged"`
  - `stageOf(w: Worktree, pr: PullRequest | null): Stage`: `comments` when the PR is open and `unanswered > 0`; `local` when the worktree has uncommitted changes or commits not pushed (also when merged); then `pushed`, `open`, `closed`, `merged` from its merge state.
  - `orderWorktrees<T>(items: T[], stage: (t: T) => Stage): T[]`: stable, in the order of the type above.
  - `STUCK_MS = 600_000` and `stuckMinutes(s: { state: string; last_item_at: string | null }, nowMs: number): number | null`: whole minutes since `last_item_at` when `state === "working"` and that is at least `STUCK_MS`; else `null`.
  - `<WorktreeShapes :ids="string[]" :max="number" />`: one shape per worktree in order, colored by stage with the existing stage colors; then "+N" when more than `max`; then the total `unanswered` count when above 0. Hover or focus opens a light popover that lists each worktree: repo and branch name, the stage in words, and the PR number when there is one.

Card: while a turn runs, the status line reads as in plan 1; when `stuckMinutes` is not null, the line turns red with the alert icon, and its tooltip is "No update for N min". The page re-evaluates every 30 s without a new snapshot.

- [ ] **Step 1: Write the failing tests:**
  - `stageOf`: an open PR with `unanswered: 2` is `comments`; a merged worktree with `local_only: 1` is `local`; a dirty worktree with an open PR is `local`; a clean pushed one is `pushed`; open, closed, merged map to themselves.
  - `orderWorktrees` on `[merged, open, comments, local, closed, pushed]` returns `[comments, local, pushed, open, closed, merged]`.
  - `stuckMinutes`: working and 11 min old returns 11; working and 9 min old returns null; waiting, ended, and lost at 60 min return null; working with `last_item_at: null` returns null.
- [ ] **Step 2: Run them and see them fail.** Run: `tests/web-worktree.test.sh; tests/web-queue.test.sh`. Expected: FAIL.
- [ ] **Step 3: Implement** the lib, the component, and the card changes.
- [ ] **Step 4: Run all checks.** Run: `npm --prefix dashboard/web-src run typecheck; echo exit=$?`, `(cd dashboard/web-src && npx vite build); echo exit=$?`, and `for t in tests/web-*.test.sh; do $t >/dev/null 2>&1; echo "$t $?"; done`. Expected: all 0.
- [ ] **Step 5: Look at it** on the sandbox (port 7491, as in plan 1): a card with two or more worktrees shows the shapes in order and the popover on hover. Screenshot into `.tmp/records-shots/`. Stop the server PID you started.
- [ ] **Step 6: Ready for review.** Do not commit.

### Task 7: The last snooze choice on the server

**Files:**
- Modify: `dashboard/server/summarizer.ts` (settings read and write; or move the settings helpers into a new `dashboard/server/settings.ts` and import them from both, if that keeps each file to one job), `dashboard/server/http.ts`, `dashboard/web-src/src/views/QueueView.vue`
- Test: `tests/server-unit.test.ts`, `tests/dashboard.test.sh`

**Interfaces:**
- Consumes: `SnoozeRule` from `lib/queue.ts` (`"1h" | "3h" | "1d" | "mon10" | { at: string }`).
- Produces: settings key `queue.snooze_rule` (stored as `{"queue": {"snooze_rule": ...}}` beside the other keys, which a write keeps); `GET /api/settings` includes `queue: { snooze_rule: SnoozeRule | null }`; `POST /api/settings/queue` with `{ snooze_rule }` validates the shape (one of the four names, or `{ at }` with a parseable time) and answers 400 otherwise.

Page: QueueView reads the rule from `GET /api/settings` on mount (default `"1h"` until it arrives) and posts it after each snooze. On the first load, a rule found in `localStorage` key `acc.queue.snoozeRule` while the server has none is posted once; the key is then removed.

- [ ] **Step 1: Write the failing tests:** server unit: set and read back each rule shape; a write keeps the `summarizer` key; a bad shape is refused. Dashboard test: POST then GET round-trips; a bad body answers 400.
- [ ] **Step 2: Run them and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run all checks** (typecheck, vite build, `tests/web-*.test.sh`, the server checks as in Task 2 Step 4). Expected: all 0.
- [ ] **Step 5: Ready for review.** Do not commit.
