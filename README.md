# agent-control-center

A shared workspace for your coding agents. It keeps each project's code,
notes, and goal files in one place. Any agent, on any machine, can
continue where the last session stopped.

It works with any agent CLI that reads `AGENTS.md`, such as Claude Code,
opencode, Codex, and Gemini CLI.

## Why use it

| Without a control center | With a control center |
|---|---|
| 🧠 Each session starts from zero. You explain the task again. | Each goal has a **goal file** with its state, decisions, and next steps. The next session reads it first. |
| 💥 Two agents edit the same checkout and break each other's work. | Each goal gets its own **Git worktree**. A guard keeps the reference checkout read-only. |
| 💻 Context stays on one laptop or inside one agent CLI. | Goal files and notes are **Markdown in Git**. They sync to every machine, and every agent CLI can read them. |
| 📜 Each tool has its own rules, and the rules drift apart. | One **`AGENTS.md`** and one set of guidelines apply to every session. |

## When it fits

✅ **Use it** if you run agent sessions across several repositories or
projects, run more than one session at a time, or move between
machines or agent CLIs.

➖ **Skip it** if you work in one repository with one agent at a time.
The agent's own memory and the repository's docs are enough for that.

## How it works

### Two sessions, start to end

Two agents work on the same project at the same time, each on its own
goal. They can run on one machine or on different machines. Goal files
and notes sync through the control center's own Git remote. Code comes
from the project's code repositories, and a project can have many.
Agents update goal files while they work. Sync runs each time a session
starts or ends, which happens many times a day (see
[When sync runs](#when-sync-runs)).

```mermaid
sequenceDiagram
    participant A as Agent session A
    participant B as Agent session B
    participant CC as Control center remote
    participant R@{ "type": "collections" } as Project code repository

    Note over A,R: 1. Each session starts
    CC->>A: Pull goal files and notes
    CC->>B: Pull goal files and notes
    A->>A: Read the fix-retry-logic goal file
    B->>B: Read the add-csv-export goal file

    Note over A,R: 2. Each session works in its own worktree
    R->>A: Fetch code into the fix-retry-logic worktree
    R->>B: Fetch code into the add-csv-export worktree
    A->>A: Edit code and update the goal file
    B->>B: Edit code and update the goal file
    A-->>R: Push code, only when you ask

    Note over A,R: 3. Each session ends: exit, /clear, /resume, or logout
    A->>CC: Push goal files and notes
    B->>CC: Push goal files and notes
```

**How to read the diagram**

| In the diagram | What it means |
|---|---|
| Column | A participant: an agent session, or a Git remote that stores work. |
| 🗂️ Stacked column | One or more code repositories. A project can span many. |
| ➡️ Solid arrow between columns | Happens without asking you. A hook or a project command runs it. |
| ⇢ Dotted arrow | Happens only when you ask for it. |
| 🔁 Arrow that loops back to its own column | Work inside the session. Nothing leaves the machine. |
| Numbered note | The phase of a session: start, work, end. |

Sessions A and B run at the same time. The diagram lists their steps
one after the other only because a diagram must draw them in some
order. A later session, on any machine, starts at phase 1 with the
latest goal files. That is how work continues across days and machines.

#### When sync runs

| Event | Sync |
|---|---|
| ▶️ A session starts: new, resumed, after `/clear`, or after the context is compacted | Pull the latest goal files and notes. Then push sync commits that an earlier session could not push |
| ⏹️ A session ends: exit, `/clear`, `/resume`, or logout | Push goal files and notes |
| 📋 `/start-project` or `/finish-project` runs | Push goal files and notes |

`/clear` and `/resume` end one session and start the next, so they push
and then pull. You do not need to quit an agent to sync. Each push
also includes the documents that every other session on the machine
has written. Claude Code runs these hooks. opencode does not sync
automatically yet.

### What each part holds

| Part | What it holds | When it changes | Synced |
|---|---|---|---|
| **Project manifest** | The project's repositories and status | When a project starts and finishes | ✅ |
| **Goal file** | One goal: its description, state, decisions, dead ends, next steps | While the agent works, and before the session ends | ✅ |
| **Notes** | Project knowledge that outlasts one goal: designs, plans, system facts | When an agent learns something lasting | ✅ |
| **Global memory** | Preferences and facts for every project | When a lesson applies beyond one project | ✅ |
| **Code** | Clones and goal worktrees | While agents work | ❌ Cloned again from the manifest |

### Where agents can write

Each project keeps its code in its own folder. An agent can read and
write in any goal worktree, in any project. The `main` checkout of each
repo is read-only. Agents cannot read or write in another control center
on the machine. The agents coordinate merges between worktrees themselves.

```text
projects/
├── billing-api/                  ← sessions A and B run here
│   ├── PROJECT.md
│   ├── goals/
│   ├── notes/
│   └── code/
│       └── api/
│           ├── main/             🔒 read-only reference checkout
│           ├── fix-retry-logic/  ✏️  worktree for session A
│           └── add-csv-export/   ✏️  worktree for session B
└── docs-site/
    └── code/
        └── site/
            ├── main/             🔒 read-only reference checkout
            └── new-nav/          ✏️  open to sessions A and B too
```

### Trackers (optional)

A project can link to Linear, GitHub Issues, or Jira. Agents offer to
update tickets when work starts and when a session ends. They never
write to a tracker without your approval.

## Daily use

Run these commands in any agent session:

| Command | What it does |
|---|---|
| `/start-project` | Creates a project, clones its repositories, and registers it. |
| `/resume-project` | Pulls the latest documents, checks which branches have merged, and summarizes each active goal. |
| `/resume-project <goal>` | Does the same, then continues that goal from its goal file. |
| `/finish-project` | Checks that no work is unpushed, records the outcome, saves lasting lessons to global memory, and deletes the project's code. |

`bin/link.sh` makes these commands available in each agent CLI. It
links them into `~/.claude/skills` for Claude Code and writes command
files for opencode. When `~/.codex` exists, it also links them into
`~/.agents/skills`, where Codex reads personal skills.

To create a goal without a worktree, for example to plan it first, write
its goal file (the status page's New goal button does the same):

```sh
bin/goal-new <goal-slug> [--project <slug>] [--title <text>] [--description <text>] [--ticket <ref>]
```

To start work on a repository, create a worktree for the goal:

```sh
bin/wt-new <repo> <goal-slug>
```

`wt-new` adds the worktree to the goal file's `worktrees:` list. A goal
that changes several repositories has one worktree in each: run `wt-new`
once per repository. The status page links every listed worktree to the
goal.

```yaml
worktrees:
  - code/api/fix-retry-logic
  - code/web/fix-retry-logic
```

Goal files from before the list have the single key `worktree:`. Run
`bin/migrate-goals` once to convert them; the status page reports the
old key until then, and `wt-new` refuses to bind such a goal file.

### The acc command

`acc` is one entry point for the commands in `bin/`. The scripts in
`bin/` still work on their own. Run `acc help` to list the commands.

| Command | What it does |
|---|---|
| `acc status` | Shows every goal, worktree, session, and release (same as `bin/status`). |
| `acc run <project>/<goal> [--agent claude\|codex] [--model <model>] [--dry-run]` | Pulls the docs, starts the agent in the goal's worktree with a prompt that points at the goal file, then pushes the docs when the agent exits. `--dry-run` prints the command and starts nothing. |
| `acc dispatch <project>/<goal> [--agent claude\|codex] [--model <model>] [--wait] [-- <message>]` | Starts a session without a terminal and prints its dispatch id. `acc dispatch --id <id> [--model <model>] [--wait] [--] <message>` continues it; `--model` applies to that turn only. `acc dispatch --stop <id>` stops the running turn. `acc dispatch --isolate <id> on\|off` turns the notes about other sessions off or on. `acc dispatch --wait-idle <id> [--timeout <seconds>]` waits until no turn runs (default 300 s); it exits 1 on timeout. |
| `acc session new <project> [--goal <goal>] [--title <title>] [--follows <session>]` | Starts a session in the project and prints its id. With `--follows`, each agent's first turn gets the logs of that session. `acc session send <session> --agent claude\|codex [--model <model>] [--wait] [--queue] -- <message>` sends a message to that agent in the session; while the agent runs a turn, the command prints `queued <id>`. The agent gets the message during that turn; with `--queue`, it runs as the next turn. `acc session attach [<session>] <goal>` and `acc session detach [<session>] <goal>` attach or detach a goal; in a session turn, the session id is optional. `acc session rename <session> <title>` renames it, which stops automatic titles for the session; `acc session rename <session> --auto` goes back to the automatic title. `acc session archive <session>...` archives sessions and deletes nothing. `acc session unarchive <session>...` brings them back, as does a new message. `acc chat` is the old name of this command and still works. |
| `acc ask "<question>" [--choice "<label>[: <description>]"]... [--multi] [--header <text>]` | For agents: asks the user a question on the status page. It works only during a turn that the page runs. The agent then ends its turn, and the answer comes as the next message. Claude Code uses its own question tool instead. |
| `acc session ls [<project>] [--all] [--json]` | Lists the open sessions, with the command that continues each one in a terminal. `--all` adds the ended and archived sessions. |
| `acc sessions [--all] [--json]` | The same as `acc session ls`. |
| `acc dashboard` | Starts, stops, or inspects the status page. |
| `acc goal new <goal> [--project <slug>] [--title <text>] [--description <text>] [--ticket <ref>]` | Creates a goal file without a worktree (same as `bin/goal-new`). |
| `acc wt new\|ls\|prune` | Creates, lists, or prunes worktrees. |
| `acc sync pull\|push` | Pulls or pushes the control-center documents. |
| `acc link` | Wires this center into the agent CLIs. |
| `acc bootstrap` | Sets up a new control center. |
| `acc branch-status` | Reports whether a goal's branch has merged. |
| `acc icons` | Manages custom project icons. |

Examples:

```
acc run my-project/my-goal
acc run my-project/my-goal --agent codex --model gpt-5
```

A dispatched session runs each turn in the background in auto mode.
It writes its turns to `.state/dispatch/<id>/turns.jsonl`. If auto mode
refuses an action, the agent ends its turn and asks you a question. Your
reply continues the session. Codex dispatch needs the Codex hooks
trusted once: run `/hooks` in Codex.

Claude Code can create and update private artifact pages on claude.ai
during these turns, such as a design board. The agent gives the link in
its reply. It cannot delete a page, because that needs a confirmation.
Set `CLAUDE_CODE_ARTIFACT=0` in the environment of the status page or of
`acc dispatch` to turn this off.

A session is one conversation with an agent. It starts on the status
page, with `acc session new` or `acc dispatch`, or in a terminal when
you run `claude` or `codex` inside the center. All of them are in one
list. A session belongs to one project, or to none when it runs outside
every project, and has one goal or none. It has at most one agent per
harness. You and its agents can attach a goal of the project to the
session and detach it (`acc session attach` and `acc session detach`).
When you attach a goal, the current goal is detached in the same step.
`acc dispatch <project>/<goal>` creates a new session with that goal
attached.

**Harness session** is the name in the code and the records for the
agent CLI's own session, which `claude --resume` continues. The hooks
write one record for each in `.state/harness-sessions/<id>.json`. A
session's title, goal changes, and archive time are in
`.state/sessions/<id>/meta.json`. A session that started in a terminal
gets that file when you first act on it: send a message, rename it,
archive it, or attach a goal. Older centers kept these in
`.state/sessions/` and `.state/chat/`. The first `acc` command or status
page start after the update moves them, and leaves `.state/chat` as a
link for programs that still run. Restart the status page after the
update.

**Archive** marks a session as finished with, and deletes nothing. An
archived session asks for no attention and has no tab. To archive:

- Click the archive button on a session, wherever it shows.
- Press `E` on a session row, on a selection, or on an open session.

Unarchive brings the sessions back. So does a new message, or a new
prompt in the session's terminal. In the Queue, `Cmd+Z` undoes the last
archive.

A session gets an automatic title. After its first turn on the status
page, and again after every fifth turn, the status page server runs the
summarizer command (the Settings command for session summaries) with
`dashboard/server/title-prompt.md` and the session's messages. It saves
the reply as `auto_title` in the session's meta. A rename
(`acc session rename`, or the page) sets `title_source` to `user`, and
automatic titles stop for that session. `acc session rename <session>
--auto`, or `Use automatic title` on the page, sets it back to `auto`.
The page shows the renamed title when `title_source` is `user`, else the
automatic title, else the first line of the first message. A failed run
leaves the title as it is. Titles run only while the status page server
runs.

The status page and a terminal can take turns with one session. Only one
of them writes to it at a time:

- While a session runs in a terminal (its harness session record is
  interactive, has not ended, and its process has the recorded start
  time), the page shows the resume command, Copy resume command, and
  Take over here in place of the message box, and `acc session send`
  refuses. Take over here (`POST /api/session/takeover`) checks the
  process's start time, sends it SIGTERM, and waits up to 10 seconds
  for it to exit. If it does not exit, the page says so and the session
  stays in the terminal.
- When the terminal process has ended, the message box continues the
  session in its own folder.
- The page reads the harness transcript (`transcript_path`: a Claude
  Code JSONL file or a Codex session file) and shows the turns that ran
  in the terminal, marked with a terminal icon, with the other turns in
  time order. They are read each time, not stored.
- The session header copies the command that continues the session in a
  terminal: the record's `resume_command`, else
  `cd <folder> && <harness> --resume <id>`.

The agents of one session can run turns at the same time. Each has its
own lock. Before each message, the control center adds a note to the
prompt. The note lists the other agents in the session that ran or ended
turns since this agent's last message, or that run a turn now, with the
path to each log. The user item in `turns.jsonl` stores the note and the
model of the turn. An agent with `--isolate <id> on` gets no note.

On the status page, `New session` in the icon bar starts a session.
A goal row and the goal panel also have
`New session`, which starts a session with that goal attached. A session
page shows the conversation, a `Stop` button while a turn runs, a `Show`
filter for one harness, and the message box with a harness and model
picker. The model picker lists the models each harness keeps in its
local catalog (`~/.claude/cache/model-catalog/` for Claude Code,
`~/.codex/models_cache.json` for Codex) and the models used in the
session. To use a model that is not listed, type its name and pick
`Use <name>`; the picker then keeps that name for the harness.

To add an image to a message, paste it into the message box. The
control center stores the image in
`${XDG_DATA_HOME:-~/.local/share}/agent-control-center/chat-images/`
(set `ACC_IMAGE_DIR` to change the folder) and puts `[Image #n]` in the
text at the cursor. A preview of each image shows under the text.
Remove a preview, or delete every `[Image #n]` from the text, to remove
the image. When you send, the message ends with one line per image
with its file path, and the agent opens each file with its file tools.

Next to the conversation is a panel with text tabs. `Files`, `Context`,
`Goal`, and `Subagents` (with a count) come first and stay in view. A
Codex-only session has no `Subagents` tab. The tabs that you open (files,
diffs, and subagent results) come after them. Each one has a close
button, and they scroll sideways.

- `Files`: a search over the worktrees and the project docs, then the
  files the session changed, grouped by worktree with added and removed
  line counts, then the goal files and notes. The line counts open the
  diff. A file in another project's worktree opens read only.
- `Context`: the attached goal, the session's agents, related sessions,
  and the goal's worktrees. Each agent shows its token totals and a
  `Notes about other sessions` switch that turns its notes on or off.
  The tab also lists the session's turns, each with its subagent count,
  duration, and date. Select a turn to scroll the conversation to it.
- `Goal`: the goal's status and summary.
- `Subagents`: the subagents grouped by turn, newest turn first. Select
  one to open its full result as a tab.
- File tabs: at most 5. A file shows as rendered Markdown in `Preview`.
  `Edit` opens an editor, and `Save` (or Cmd+S) writes the file. If the
  file changed on disk since you opened it, the save stops and `Reload`
  reads it again. Files in a `code/<repo>/main` reference checkout or a
  `.git` folder cannot be saved.

In the conversation, each reply shows in full. The agent's work before
the reply (its progress notes and tool calls, in order) folds into one
line, such as `43 steps and 24 updates`; click it to read the work.
While a turn runs, the newest tool call shows under that line.

You can send a message while an agent runs a turn. It shows at
the end of the conversation at once, with a dashed edge and `Waiting`,
until the agent has it. You can remove it there.

- The agent gets the message during the turn. It reads the message at its
  next step, after the tool call that runs now, so a long tool call
  delays it. The message then shows at that place in the conversation.
- If the agent has no step left, Claude answers the message right after
  its reply, in the same turn. For Codex, the message runs as the next
  turn.
- `Queue instead` makes the message wait for the turn to end. The
  queued messages run together as the agent's next turn.
- A message for another model than the turn's model is queued.
- Codex gets the message through its session hook, which `bin/link.sh`
  installs. Without the hook, the message runs as the next turn.

`Stop` drops the messages that the agent does not have yet and puts
their text back in the message box.

When a turn fails because the agent CLI has no valid login, the failed
turn shows `Sign in`. The page then runs the CLI's own login command:

- Claude Code (`claude auth login`) opens its sign-in page in your
  browser. If no page opens, use `Open sign-in page` and enter the code
  that the page gives you.
- Codex (`codex login --device-auth`) shows a one-time code. Enter it on
  the page that `Open sign-in page` opens.

`Send again` sends the failed message again. Queued messages wait and
run after that turn. A sign-in that is not finished stops after 15
minutes, or when the status page server stops. The CLI stores the
login; the control center does not read it, and keeps the link and
codes out of its logs. If an environment variable such as
`ANTHROPIC_API_KEY` or `CODEX_API_KEY` supplies the login, the page
names the variable instead, because a sign-in does not replace it.
Settings has the same sign-in under `Agent sign-in`. It shows what each
CLI has stored, so an expired login can still show as signed in.

Turn on `Desktop notifications` in Settings to hear from your agents
while you work in another window. You get a notification when an agent
finishes a turn, asks a question, fails, or waits for a permission,
also for a session in a terminal. Settings also lets you pick which of
these events notify you, leave out sessions in a terminal, hide the
text of the reply, question, or error, turn off the sound, and send a
test. A click opens the session: as the top card when the window shows
the Queue, else on its own page. The picture is the control center's
icon, with a dot in the color of what happened. Nothing shows for the
session or the Queue that you look at, or for a turn that you stopped.
The page must be open in a tab; the tab can be hidden. The choices are
kept in the browser.

You can install the page as an app: use `Install` in Settings, or the
browser's own menu. The app has its own window. While it is open, the
notifications show its name and icon in place of the browser's. macOS
has a separate notification setting for the app, so allow it there. The
app needs the status page server to run.

The app's icon shows how many unread sessions wait for you in the Queue,
the same number as on `Queue` in the page. The left and right arrow keys
in the Queue mark the session read, and so does its page in Focus. A
session is unread again after its next turn. A browser tab shows a dot on
its icon instead of the number. Snoozed and archived sessions do not
count. In a hidden window, the number can be up to a minute old. The
app must be open, and the browser must support badges, as Chrome and
Edge do on macOS and Windows.

The message box keeps your draft in the browser for each session, so a
reload or a visit to another session does not lose it. A send clears it.

Under each agent turn, a chip names each file that the turn edited. A
click opens the file in the panel.

`bin/link.sh` also installs a global `acc` in
`~/.config/agent-control-center/`. It links that file into
`~/.local/bin` when that directory exists. The global `acc` runs the
center that contains your current directory. Outside every center it
prints `acc: not inside a control center`.

### See the state of all work

The status page answers four questions across every project: which goals
are active, which are paused, which need cleanup, and which
worktrees you can remove.

```sh
bin/dashboard           # starts the page in the background and opens it
bin/dashboard stop      # stops it; `status` and `logs` also work
bin/status              # the same summary in the terminal
```

The page is at http://127.0.0.1:7480/ and only this machine can open
it. If port 7480 is in use, the server takes the next free port and
`bin/dashboard` prints the address. `--port <n>` asks for one port and
fails if it is in use. Running `bin/dashboard` again opens the running
page. The first start installs the page's node modules with `npm ci`,
and so does the first start after the lock file changes. While a
browser has the page open, the server checks worktrees every minute
and pushes changes to the page as they happen; when no page is open,
it does nothing. It fetches from GitHub only while a tab with the page
is visible: every 10 minutes, and at once when you return to the tab
after more than 10 minutes. A hidden tab causes no fetches.

Click any row to open its details and actions. Names of other things on
a row or in the details (a project, goal, worktree, session, repo,
branch, commit, or PR) are links to them. Every page and every open
details panel has its own URL, so Back, Forward, reload, and copied
links work. Press `⌘K` to jump to a view, project, goal, worktree,
session, or repo, and `?` for the keyboard shortcuts.

The icon bar at the left has, from top to bottom: the control center's
icon, New session, Queue, Focus, Goals, Projects, Worktrees,
Releases, and Settings. The page opens on the Queue.

| View | What it shows |
|---|---|
| Queue | Every session that is not archived or snoozed, from the status page or a terminal, one card at a time. Sessions that wait for your reply come first: questions, then the longest wait. Lost, working, idle, and ended sessions follow. The count on the icon is the sessions that wait for you. The page around the card is dim until the mouse or keyboard focus is in the icon bar or the header. Left and Right go around the queue with no end. Up starts a follow-up session: its agent gets the logs of the session on the card. Shift+Up starts a new session with no link to it. Both open in the Queue. An empty Queue offers a new session and lists the snoozed sessions below. |
| Focus | The session tabs. Opens the last tab you used, or a New session tab. |
| Goals | Goals by goal file `status:` and project status: Active, Paused, Needs cleanup, and Finished. |
| Projects | A card per project: status, disk use, and clones that no worktree or open goal uses. Finished projects have their own tab. |
| Worktrees | Each worktree's progress from local commit to release. Removes worktrees that hold finished work. |
| Releases | Each repository's latest release, and which of your merged changes it does not include yet. |
| A project | One project's page: its Goal section, what needs attention, goals, worktrees, sessions, and clones. |

To filter a page, press `/` and type. Plain words match names, branches,
and prompts. Qualifiers narrow the page further; the field shows each
one as a chip that you can click to edit or remove:

| Qualifier | Example | Matches |
|---|---|---|
| `project:` | `project:billing` | rows of one project |
| `repo:` | `repo:web-app` | rows of one repository |
| `is:` | `is:local`, `is:ready`, `is:working` | a state; the menu lists the states each page knows |
| `has:` and `no:` | `has:pr`, `no:goal` | rows with or without a link |
| `updated:` | `updated:<7d`, `updated:>30d` | last activity, in hours (`h`), days (`d`), or weeks (`w`) |

A leading `-` excludes (`-is:merged`). Repeat `project:`, `repo:`, or
`is:` to match any of the values. The query is in the URL (`?q=`), so a
copied link keeps it. A qualifier that a page cannot use shows as a
dashed chip and does not filter.

To search sessions, pick `Search sessions` in the command palette
(`Cmd+K`). The search lists every
session, also the archived ones, newest activity first. Plain words
match a session's title and the text of its messages; each result shows
the text around the first word. The same qualifiers work. A session also
knows `is:working`, `is:needs-you`, `is:waiting` (with `is:unread` and
`is:idle`), `is:lost`, `is:open` (it has a tab on this browser),
`is:archived`, `is:terminal`, and `has:goal`. Press Enter to open the
first result. The server finds the words in messages with
`GET /api/session/find?w=<word>` (repeat `w`).

A goal **needs cleanup** when its record and the repository disagree, or
when nobody touched it for 14 days. Examples: the PR merged but the
goal file is still active; the goal is done but its worktree is still on
disk; the goal file lists a worktree that does not exist; a session
on it ended without a session-end event.

Each worktree has a five-step track: committed here, pushed, PR open,
merged into the trunk, released. "Merged" uses GitHub PR state first,
then git ancestry, then a file comparison that detects squash merges.
"Released" means the latest GitHub release or version tag contains the
merge commit. For a repository with other tag names, set
`release_tag_match: "<glob>"` on its entry in `PROJECT.md`; set
`release: none` if it does not release.

The page can change these things, and nothing else:

- **Remove a worktree.** Only when it has no uncommitted files and no
  commits that exist only on this machine.
- **Remove a clone** that has no worktrees and nothing unpushed. A clone
  can be cloned again at any time.
- **Finish a project.** This does the file work of `/finish-project`:
  the same safety check, then it removes the project's worktrees and
  `code/`, marks open goal files done, and sets the project to done. Run
  `/finish-project` in an agent session to write the Outcome, save
  learnings, and update the tracker.
- **Set a goal's or a project's status.** This edits frontmatter (and
  the project's row in `projects/INDEX.md`); the next sync pushes it.

Before each deletion, the server checks the state again. It refuses if
a session is open in the folder. If git-ignored files such as `.env`
would be deleted, the page lists them and asks again.

The page learns about terminal sessions from a hook that `bin/link.sh`
installs. It writes one file per harness session to
`.state/harness-sessions/` (not committed). It records where the session works and its last event; it does not record the
conversation, except the first and last prompt, cut to 200 characters.

#### Project icons

Each project has an icon and a color, set in `PROJECT.md` (`icon:` and
`color:`). `/start-project` picks both; click the icon on a project
page or card to change them. An icon is a [Lucide](https://lucide.dev/icons)
name, such as `rocket`, or a custom icon, `<category>/<name>`.

Custom icons are SVG files copied from the repositories you work on, or
from any folder. They go in four categories: **General** (shown after
Lucide's icons), **Brands** (logos of products, companies, and tools),
**Status** (states such as running or failed), and **Languages**
(programming languages and file types). A one-color icon takes the
project color; a multi-color icon, such as a brand logo, keeps its
colors.

To add icons, run `/add-icons <repo or folder>` in an agent session.
The skill finds the SVG files, sorts them into the categories, and
records each source in `icons/sets.json`:

```json
{ "sets": [
  { "id": "general", "label": "General", "icon": "shapes", "sources": [
    { "repo": "acme-ui", "path": "src/icons", "exclude": ["acme-*.svg"] } ] },
  { "id": "brands", "label": "Brands", "icon": "badge-check", "sources": [
    { "repo": "acme-ui", "path": "src/icons", "include": ["acme-*.svg"] },
    { "path": "icons/added/brands" } ] } ] }
```

A source is a folder (its `.svg` files) or one `.svg` file: in a repo's
`main` clone under any project, or, without `repo`, in the center.
`bin/icons sync` copies the files to `icons/<category>/`, skips files
that contain script or load other files, and writes `icons/index.json`.
Commit `icons/`, so other machines get the same icons. The skill lists
the other source options.

The page is a Vue app in `dashboard/web-src`. The server runs it from
source through Vite, so no build is committed and an edit shows at once.
The server and `bin/status` are in `dashboard/server`. To change the
page, see `dashboard/web-src/README.md`.

### The fetch cache

The status page fetches each remote repository once, however many
projects clone it. It keeps one blob-less bare copy of each remote in
`git-cache/` (for example `git-cache/github.com/PrefectHQ/prefect.git`).
It fetches that copy from GitHub, then updates every clone of the
remote from it on this machine. Each clone borrows the copy's objects
through `.git/objects/info/alternates`, so this update copies nothing.

The clones depend on those objects, so do not delete `git-cache/` or a
copy in it. If the status page finds a copy missing, it reports
"git cache missing" and builds the copy again on its next fetch. To
remove a copy safely, first detach each clone that uses it:

```bash
git -C <clone> repack -a -d    # copy the borrowed objects into the clone
# then delete the git-cache line from <clone>/.git/objects/info/alternates
```

Your own `git fetch` in a clone or worktree still fetches from GitHub
directly, as before.

## Set up

You need `git` and `jq`. The `gh` CLI is optional; with it, branch
checks use pull request state. The status page and `bin/status` need
Node.js 22.18 or newer (no packages).

**First machine.**

1. Create your own repository from this template ("Use this template"
   on GitHub).
2. Clone it. Any location works.
3. Give the center a name that is unique on this machine:

   ```sh
   ./bin/bootstrap.sh --name <name>
   ```

4. Edit `AGENTS.md` and `guidelines/` to match how you work.

If you cloned the template itself instead, `bootstrap.sh` fixes the
remotes. It renames `origin` to `template`, turns off pushes to it, and
offers to create a private repository for the center with `gh`. Until
the center has its own `origin`, `bin/sync.sh` does not push. The
template's `owner/repo` is in `.template-remote`. If you publish your
own template, change it there.

**Each additional machine.**

```sh
git clone <your-control-center-remote> ~/projects/agent-control-center
cd ~/projects/agent-control-center
./bin/bootstrap.sh
```

The name is stored in the repository, so you do not need `--name`
again. You can run `bootstrap.sh` again at any time; it is safe to
repeat.

**Centers from before goals.** Older centers call a goal a "task" and a
goal file a "handoff". `bin/link.sh`, which `bootstrap.sh` and the
template update run on each machine, also runs `bin/migrate-goals`. That
script moves each `projects/<slug>/handoffs/` folder to `goals/` and
updates the session records on this machine. It is safe to run
again. Run it when no agent sessions run (check with `acc sessions`),
because a running session still uses the old names.

## Several control centers

You can keep separate centers on one machine, for example `work` and
`personal`. Create each one from this template with its own name. A
session uses the center that it runs inside. Sync and the write guard
cover every center on the machine. There is no default center: each
center's rules apply only to sessions inside it.

## Rules for agents

`AGENTS.md` holds the rules that every session follows: workspace
limits, commit policy, goal file discipline, and how to share the machine
with other sessions. `guidelines/` holds the writing and coding
guidelines, including adjustments for each model.
