# Queue and Focus: status page redesign

Status: draft for approval, 2026-12-22. Goal file: `projects/agent-control-center/goals/session-management.md` in the control center. Ticket: https://github.com/znicholasbrown/agent-control-center/issues/34.

Design canvas (the visual source of truth for every view below): https://claude.ai/artifact/XxN7E1YKzWCbKx5ZewzAJc. Board ids in this document (Y1, AC3, FA2, and so on) name boards on that canvas. Board generators are in the worktree's `.tmp/board1/` (gitignored scratch); they are mockups, not code to reuse.

## 1. Intent

Today it is hard to manage many agent sessions across many projects on the status page. The user has to scan Home, the Goals sidebar, and session pages to find what needs them, and a waiting session cannot be put aside (issue #34).

The redesign builds the app around two ways of working:

- **Queue:** clear the sessions that wait on the user, one card at a time, fast, by keyboard.
- **Focus:** look deep into one session: its chat, files, context, goal, and subagents.

Goals stay the long-term unit of work. A goal collects many sessions and many worktrees, often in several repos. The goal view shows the goal's worktrees and its sessions.

Why now: the number of parallel sessions has grown past what Home and the session page can show. The user wants to iterate on the local app until the result is right; a migration of existing data follows.

## 2. Goals, non-goals, anti-goals

Goals:
- A waiting app session can be answered, snoozed, archived, or followed up without leaving the keyboard.
- The user sees at a glance which sessions are working, which are stuck (no update for 10 minutes), and which worktrees need attention.
- Focus shows everything the small cards show, and more: files, context, goal, subagents.
- Sessions may work across many worktrees and projects. The app records which worktrees each session wrote to.
- Issue #34 is solved: snooze and dismiss for sessions that wait on input.

Non-goals (this round):
- Cleanup. It is set aside. The Worktrees tab will likely carry most cleanup later.
- Mobile and touch. Desktop first.
- "Take over here" in Queue. A terminal session's card has no reply box; Open in Focus has the button.
- Inline diffs in Queue.

Anti-goals (the work fails if these happen, even if features work):
- Content shifts between Queue cards. The card size and position are fixed.
- New copy that explains the design. Meaning comes from icons, color, position, weight, and motion; words are data, existing app copy, or the decided action words.
- Bare project colors as identity. The project's full name and icon are used everywhere.
- Dimmed or desaturated state colors.
- Inverted dark tooltips. Tooltips and popovers use the light app theme.

## 3. Constraints

- The app is the Vue 3 and shadcn-vue dashboard in `dashboard/web-src/` with its Node server in `dashboard/server/`. Follow `guidelines/coding.md` and the repo's conventions.
- The user's real control center runs this dashboard at http://127.0.0.1:7480. Do not restart it; test on a separate port.
- Session state lives in `.state/` under the center root (for example `.state/sessions/<id>/meta.json`, `.state/session-summaries/<id>.json`). The migration must keep existing sessions, goals, and worktrees readable.
- Every icon that replaces words has a tooltip with the words. Accessible as drawn: real buttons, labels, focus order, 4.5:1 contrast.
- Keyboard shortcuts must not fire while focus is in a text field, except where stated (Esc).

## 4. Approaches considered

1. **Rebuild the views inside the current app (chosen, the lead's call).** Keep the server, the component library, the state scanner, and the shared components (state glyphs, project icons, file view, chat thread, resizable panel). Replace Home and the Sessions list with Queue and Focus, rebuild the goal view, and extend the server for the new records. Trade-off: some old code shapes the new views; the cost is cleanup of old components as each view is replaced.
2. **A new app beside the old one.** A new web app and server reading the same `.state/`. Trade-off: a clean start, but two apps write the same state during the transition, and every shared part (chat rendering, file view, scanner) is duplicated.
3. **Incremental changes to the existing views.** Add snooze and a Queue page, keep Home and the Sessions page. Trade-off: cheapest, but the user asked to replace Home and to make Focus deeper, not wider; this approach keeps the redundancy the redesign removes.

Approach 1 fits the decisions: the user wants to iterate locally, keep today's session view as the Focus base, and keep Releases and Goals. The user has not picked between these approaches explicitly; this is the lead's call, listed for review.

## 5. Navigation

The left icon rail, top to bottom (Home is removed, with its code):

1. The control center's icon (unchanged).
2. **New session**: a plus on the app's most prominent button style (dark filled), tooltip "New session". It opens a New session tab in Focus. (FA3)
3. **Queue**: the stacked-layers icon. The tooltip carries the pile count.
4. **Focus**: replaces the Sessions tab; there is no separate session list page. Icon: a chat bubble (lead's proposal; today's robot icon goes).
5. **Goals**, **Projects**, **Worktrees**, **Releases**: unchanged icons.
6. **Settings** at the bottom.

The goals sidebar is removed from every view (user, 2026-12-22): Queue, Focus, Goals, Projects, Worktrees, Releases, and Settings. The Goals view is the place for goals. The rail stays on every view.

## 6. Queue

Boards: AC1 to AC3 (page "Round 14"), AA6 (left-move motion, page "Round 12").

### 6.1 Which sessions are in the pile

- Changed 2026-12-27 at the user's request: every session that is not archived and not snoozed, in any state, from the app or a terminal. (Before: only app sessions that wait on the user.) An archived session returns to the pile when a new turn ends (see 10.1).
- Order: sessions that ask a question first, then finished turns; oldest first within each group. Then lost, working, idle, and ended sessions; newest first within each group. The rail's count covers only sessions that wait on the user. "Asks a question" comes from the summarizer (see 9.4).

### 6.2 Layout

- The card has one fixed size and position for the window. At 1440 by 900: the card is 1200 by 670, with padding at the sides for the left and right key tabs, and a fixed 112 px band at the bottom for the pile. The band keeps its height when the pile gets smaller. Size and position never change between cards.
- Header line, small text: project icon and full name, "/", goal title, a drawer icon. This part opens the goal drawer (the goal's context, without leaving Queue). A session with no goal shows only the project. At the right of the line: a labeled "Open in Focus" button.
- Title block: state glyph, session title, the condensed worktree shapes at the right (see 8), and the short summary on the next line in muted text.
- Chat: fills the rest of the card. Earlier turns fold to one line each. The user's message is a bubble. Each step folds to one line. A short turn sits at the bottom next to the reply box, and the empty space is above it. A long turn scrolls inside the card body; the header, title block, and reply box stay fixed.
- Running turn: a status line closes it: spinner, "Working", the working time. After 10 minutes with no new log item, the line turns light red and adds the alert icon and "No update for N min". (AC3)
- No last-message time on the full card.
- Reply box at the bottom. Sending a reply moves the card away and brings up the next card.
- Pile: thin sheet edges under the card, each with state glyph, project icon, title, worktree shapes, and time; a count chip at the right.
- Key tabs sit flush with the card's edges: up above the card, left and right at the sides, down hanging from the card's bottom edge over the pile. Each tab shows its icon and key caps.

### 6.3 Keys

| Key | Action |
|---|---|
| Left arrow | Previous card in the pile |
| Right arrow | Next card in the pile |
| Shift+Left | Snooze menu, the last choice selected: 1 hour, 3 hours, 1 day, Monday 10:00, any date and time |
| Down arrow | Archive confirm dialog |
| Down arrow twice (second press within about 400 ms) | Archive with no dialog |
| Up arrow | Follow-up session form for the same goal |
| Up arrow twice | New session form with no goal |
| Esc | Close what is open (menu, dialog, form, reply focus). Never changes data; the card stays. |
| Cmd+Z (Ctrl+Z off Mac) | Undo the last card action, when focus is not in a text field. Inside a text field it is normal text undo. |

- Tab or the mouse focuses the reply box. Arrow keys do not act while focus is in a text field.
- The last snooze choice is stored as a rule (for example "next Monday 10:00"), not as a fixed time.
- Sending a reply (user, 2026-12-22): the reply is held for about 5 seconds before it reaches the agent. Undo in that window cancels the send cleanly: the text goes back in the reply box and the card goes back on top. After the window, undo is available until 60 seconds after sending; it stops the turn, puts the text back, and puts the card on top, but the message and any changes the agent made stay in the session. An Undo toast with a countdown shows during the 60 seconds; while the send is held, the card shows it as sending, not working.
- Up arrow (lead's call): the follow-up form starts a new session on the same goal. The new session's first message carries a link to the original session. The original session stays in the pile unchanged; the user archives or snoozes it separately.
- Motion: cards move in the direction of the action (CSS transitions). With reduced motion, every move is a short fade.

## 7. Goal view

Boards: Y1 to Y3 (page "Round 10") for the worktree graph; AB2 and AB3 (page "Round 13") for the session cards; AC4 (page "Round 14") for the overlay.

- Header: project and goal title, state, ticket, more actions. Under it, the goal's status summary from the summarizer, at most two sentences, with "Updated N min ago".
- **Session cards row** under the summary: the dotted "New session" card first (starts a session on this goal), then one small card per session of the goal (see 8.1). Grid `repeat(auto-fill, minmax(290px, 1fr))`: four per row at 1440, three at 1024, wrapping to more rows.
- Selecting a session card opens the full Queue card as an overlay over the dimmed goal page, at the same fixed size as in Queue, with the goal's open sessions as its pile and Close (Esc). The overlay works as a subset of Queue: same keys, limited to this goal. As each card is addressed, it shrinks back into its spot in the row. (AC4, AB5)
- **Worktrees** below: a branch graph per repo (X3 and Y1). Node shapes: dashed hollow circle for local changes, hollow blue ring for pushed, filled blue disc for pull request open, outlined disc for draft, violet disc on the main line for merged, a ring in the cleanup color with a dashed edge for closed without merging. Repos and stacks fold and open with a bordered chevron button (aria-expanded, "Show less" or "Show more"). A repo line counts its worktrees by stage, each count drawn with its node shape. A folded stack is one row: node with a stacked shadow, top branch name, all PR numbers, combined review marks, newest date. Rows keep facts a node cannot show (file counts, commits not pushed, release tag), review comment counts, and approval marks. Hover shows the stage in the app's words ("Pushed, no PR"). No session lanes and no links from rows to sessions.

## 8. Session cards

### 8.1 Small card (goal view, New session tab, and pile sheets in reduced form)

Boards AB1 and AB2. Each small card shows:
- State glyph, title (clamped), and the working time in blue (only while working).
- The short summary (up to three lines at the larger size).
- Worktree shapes: up to the number that fits, then "+N", then the count of review comments without a reply. Hover opens a light popover with each worktree's repo and branch name and its stage in words, including PR numbers.
- The time of the last message. When stuck (working, no new log item for 10 minutes or more): a red border, a red time with the alert icon, tooltip "No update for N min".
- In the New session tab, sessions open in a tab carry a small mark with the tooltip "Open in a tab".

### 8.2 Worktree order (every size)

PRs with review comments without a reply first, then local changes, pushed, PR open, closed, and merged always last. A merged branch with commits not pushed counts as local changes.

### 8.3 Full card

The Queue card (6.2). It shows the same fields as the small card, except the last-message time; the working time and the stuck alert move to the running turn's status line.

## 9. Focus

Boards FA1 to FA4 and FA2b (page "Round 16").

- Top row: the project switcher at the top left (default All projects; it filters the sessions listed in the New session tab), then the session tabs (project icon, title, state glyph; full project name in the tooltip), then "+" which opens a New session tab.
- Session header (as the Queue card's header and title block): project / goal line (selecting the goal swaps the whole screen to the goal view; no drawer in Focus), title with worktree shapes, summary, then Archive, the session menu, and the panel toggle.
- Chat in a centered column, up to about 780 px wide, with the running-turn status line and stuck alert as in Queue.
- One resizable right panel, built on the existing `SessionPanel.vue` pattern (drag edge, Left and Right keys on the focused separator, width kept per session). Text tabs:
  - **Files** (default): the files the session changed, grouped by worktree, each group with its stage shape, repo and branch, and the app's local-state words; each file with added and removed line counts. Files outside any worktree form their own group under the project. Files the session only read are reached through search, not listed. "Goal files and notes" folds at the bottom.
  - **Context**: where it runs, token counts, the session's turns (subagent count, duration, date). Selecting a turn scrolls the chat to it.
  - **Goal**: the goal's state and summary.
  - **Subagents** (with a count): subagents grouped by turn, newest turn first; each row has name, first line of its result, state glyph, duration.
  - An opened file, diff, or subagent result becomes one more closable tab in the same row (Preview, Diff, Edit for files, as in today's `FileView.vue`).
- Terminal sessions: the bar with the resume command, "Copy resume command", and "Take over here" replaces the reply box. (FA4)
- **New session tab** (FA3): the new session box, then a divider labeled "Or pick up an existing session", then every session as a small card, newest first. Picking a session already open in a tab switches to that tab; picking any other opens it in a new tab.

## 10. Server and data changes

### 10.1 Snooze and dismiss (issue #34)

- Dismiss is archive (user, 2026-12-22). There is no separate dismiss action. Archive changes meaning everywhere: an archived session comes back (its `archived_at` is cleared) when a new turn ends. Today archive is permanent; this is a behavior change for the Focus archive button and the CLI too.
- Store on the server, in `.state/sessions/<id>/meta.json` beside `archived_at`: `snoozed_until` (ISO time). Per-browser storage would leave the CLI counts and the summarizer queue out of step.
- A snoozed session leaves Queue until `snoozed_until`, then returns to its place in the order. A new turn ending clears `snoozed_until` and `archived_at`.
- The last snooze choice (a rule such as "1 day" or "next Monday 10:00") is a user preference stored on the server.
- Undo restores the previous meta values.

### 10.2 Session to worktree records

- Goal membership (user, 2026-12-22): a goal's sessions are the sessions attached to the goal. A goal's worktrees are its own `worktrees:` list plus every worktree its sessions wrote to, in any project. The worktree shapes on a session card are the worktrees that session wrote to.
- Sessions and worktrees are many-to-many. The app records which worktrees a session wrote to, from the file paths of its tool calls (writes and edits, and shell commands that write inside a worktree). Round 8 extracted these from transcripts (`.tmp/round8/writes.py`); the build needs a durable record kept as the session runs or as the scanner reads its log.
- The goal view and the cards read worktree stages from the existing scanner (`dashboard/server/scan.ts`, `git-cache.ts`) and PR state from the existing PR lookups.

### 10.3 Stuck sessions

- A session is stuck when it is working and has had no new log item for 10 minutes or more.
- The current state model can mark a session ended while its last log item looks like work in progress (seen on "Last runs page handoff"). The build must use one reliable source for "working" (the harness process and turn state), not the last log item alone, so the alert does not fire on ended sessions.

### 10.4 Summaries

- Session summary: the short one-line summary on cards comes from the summarizer (`summarizer.ts`, `summary-prompt.md`, stored in `.state/session-summaries/`). Add an "asks a question" yes or no field; a trailing "?" is too weak a signal.
- Goal and project summaries: at most two sentences each, from the same summarizer. Regenerate only when there is activity newer than the stored summary. The goal summary shows in the goal view header; the project summary shows on each project's card in the Projects view and on the project page (lead's call on placement; the user asked for both).

### 10.5 Subagent records

- The Subagents panel needs each subagent's start, end, state, and result. Today the log pairs only some starts with their results (12 of 26 in one real session could not be paired when several ran in parallel), and handback text is cut at 120 characters. The build needs a record with an id that pairs start and result, and the full result text or a path to it.

### 10.6 Working across worktrees and projects (guard)

- Today `bin/guard-path.sh` blocks file operations outside the session's project and its worktrees, deciding from the session's working directory.
- New rule: a session may read and write in any worktree, in any project. It still never edits `code/<repo>/main`, and the existing protections (no `git clean -dfx` at the root, disposable dependency folders) stay. Agents coordinate merging between worktrees themselves.
- `AGENTS.md`, the workspace discipline section, and the guard's tests change with it.

### 10.7 Harness coverage (lead's call)

- Build for Claude sessions first. Codex sessions degrade cleanly: a panel or signal that cannot be extracted for Codex (session to worktree records, subagents, the stuck alert) is hidden or shows its empty state, never wrong data. Codex parity is a follow-up.

## 11. Migration

- Remove Home (view, route, rail entry, and components used only by it) and the Sessions list page; the Focus rail entry opens the session tabs.
- Existing sessions keep working: new meta fields are optional; absent fields mean not snoozed, not dismissed.
- Session to worktree records: backfill from existing transcripts once (as Round 8 did), then record going forward.
- Old URLs to Home and the Sessions list redirect to Queue and Focus.

## 12. Calls made by the lead (for review)

- Approach 1: rebuild the views inside the current app (section 4).
- The Focus rail icon is a chat bubble (section 5).
- Up arrow: the original session stays in the pile; the new session links to it (section 6.3).
- Project summary placement: Projects view cards and the project page (section 10.4).
- Claude first, Codex degrades cleanly (section 10.7).

## 13. Left to the builder

- Component structure, state management, and file layout inside the existing app.
- Exact animation timings and easing, within "cards move in the direction of the action, fade with reduced motion".
- The exact icon for Focus, within "a chat bubble".
- How the session-to-worktree record is captured (hook, scanner pass, or both), as long as it is durable and backfilled.
- Responsive behavior below 1024 px, as long as Queue keeps a fixed card size per window size.
