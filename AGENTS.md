# Agent Control Center

This repository is the control center for all agent work on this machine.
It wraps every project checkout. Any agent session launched under
`projects/` inherits these rules.

Layout:

```
agent-control-center/
├── AGENTS.md            ← this file: global rules for every agent
├── guidelines/          ← writing and coding guidelines
├── skills/              ← lifecycle skills (/start-project, /resume-project, /finish-project), /add-icons
├── memory/              ← global memory (committed, syncs via git)
├── templates/           ← PROJECT.md, goal, and notes templates
├── bin/                 ← acc (one entry point), goal-new, wt-new, wt-ls, wt-prune, status, dashboard, icons, guard-path.sh, sync.sh, bootstrap.sh, migrate-goals
├── dashboard/           ← status scanner and the local status page (bin/status, bin/dashboard)
├── icons/               ← custom project icons copied from repos (bin/icons sync; optional)
└── projects/            ← one directory per project
    ├── INDEX.md         ← registry of all projects
    └── <slug>/
        ├── PROJECT.md   ← manifest: repos, remotes, status, extends
        ├── goals/       ← one goal file per goal (committed)
        ├── notes/       ← project memory (committed)
        └── code/        ← clones + worktrees (GITIGNORED, disposable)
```

## Workspace discipline

Mistakes in the wrong checkout waste time and tokens. Follow these rules:

- You may read and write in any goal worktree, in any project of this
  center (`projects/<slug>/code/<repo>/<goal>`). Work often spans
  projects, so the guard does not limit you to the project your session
  started in.
- Other sessions may work in the same worktrees. Coordinate merges
  between worktrees yourself: before you merge one goal's branch into
  another worktree, check that worktree's goal file and `git status`, so
  you do not overwrite work in progress.
- Never read or write inside another control center (a directory with
  its own `.control-center` file). Its rules, goals, and sessions are
  separate from this center's. A guard hook enforces this; if it blocks
  you, correct your path. Do not work around the guard.
- `code/<repo>/main` is a read-only reference. You may read it from any
  project. Never edit it, because every goal worktree branches from it
  and other sessions read it as the current upstream state. Exception:
  disposable dependency and cache folders (`node_modules`, `.venv`,
  `__pycache__`, and similar) may be installed or deleted in `main`.
  The guard allows exactly that set.
- Do not write at the `code/` or `code/<repo>/` level. Use `bin/wt-new`
  and `bin/wt-prune` to add and remove worktrees, so the goal files stay
  in step with the disk.
- The guard follows `cd`, `pushd`, and `git -C` inside one command, so
  a relative path after `cd code/<repo>/main` counts as a path in
  `main`.
- In goal files, notes, and memory, store repo-relative paths, never
  absolute paths into a specific worktree. Absolute paths go stale when
  worktrees change and cause the next agent to work in the wrong tree.
- Never run `git clean -dfx` at the control-center root. It would delete
  every ignored `code/` directory on the machine.

## Worktree rule

- `code/<repo>/main` is the reference checkout. Read it, pull it, never
  edit it.
- Create a worktree only when you are about to edit repo X and your
  current goal has no worktree in repo X. Use `bin/wt-new <repo> <goal-slug>`.
  It creates `code/<repo>/<goal-slug>`, copies untracked env files, and
  creates the goal file if missing. Then it adds the worktree to the goal
  file's `worktrees:` frontmatter list. A goal may have worktrees in several
  repos: run `wt-new` once per repo. A goal file without a `worktrees:` list
  is unbound.
- To create a goal before any code work, use `bin/goal-new <goal-slug>`.
  It writes the goal file and creates no worktree. People
  create goals the same way from the status page (New goal).
- Reuse the goal's existing worktree for follow-up work on the same
  branch or PR.
- One session may work across worktrees in any project; you do not
  need a separate session per worktree.
- Do not create a worktree for read-only exploration. Read `main`.
  Each worktree is a full checkout that someone must prune later.

## Memory protocol

| Scope | Location | Content |
|---|---|---|
| Global | `memory/global/` | User preferences, cross-project facts |
| Project | `projects/<slug>/notes/` | Durable project knowledge; spans that project's repos |
| Goal | `projects/<slug>/goals/<goal>.md` | Live session state, next steps |
| Repo | inside each repo (`AGENTS.md`, docs) | Team-owned; travels with the repo |

Rules:

- Read the relevant `INDEX.md` first; open detail files on demand.
- Make line-level edits to memory files. Never rewrite a file wholesale.
- Re-read a memory file immediately before you write to it; another
  session may have changed it.
- On `/finish-project`, distill goal files and notes into the PROJECT.md
  outcome section, and promote durable cross-project learnings to
  `memory/global/`.

## Goal file discipline

- Read your goal file before starting work.
- Keep `status:` to one of `active`, `paused`, `done`, or `abandoned`,
  with no text after it. `bin/status` and the status page classify
  goals by this value; put the reason in the body.
- To see work that needs cleanup across projects (merged but still active,
  finished but worktree on disk, lost sessions), run `bin/status`.
- Update it before your session ends: current state, decisions made,
  dead ends, and concrete next steps. The next session (possibly on
  another machine, possibly another agent CLI) starts from that file.
- Reference plans, ADRs, and commits by path or hash. Do not restate
  their content.

## Tracker hygiene

Projects may link an external tracker (Linear, GitHub Issues, Jira).
The link lives in PROJECT.md frontmatter:

```yaml
tracker:
  type: linear            # or github, jira, ...
  project: <url or id>
  milestone: <url or id>  # optional
  parent: <url or id>     # optional parent issue
```

`tracker: none` records an explicit opt-out: skip every tracker step
for that project. A missing `tracker:` key means the question was
never asked; ask once at a natural moment and record the answer.

Each goal's ticket lives in its goal file frontmatter. The convention
mirrors worktree binding:

- No `ticket:` key — tracking not yet discussed. When work on the
  goal starts, ask for a ticket reference, or offer to create an
  issue under the project's tracker.
- `ticket: none` — the user declined tracking. Never ask again.
- `ticket: <url or id>` — the goal is tracked.

Keep the tracker current at these moments, one short ask each:

- Work start: offer to move the goal's ticket to In Progress.
- Session end: if the goal file update records new decisions or a
  status change, offer to mirror them to the ticket as one batched
  update.

Hard rules:

- NEVER write to a tracker without explicit approval in the current
  session. Reads are always allowed. State every proposed write
  concretely before asking ("move ENG-123 to Done and comment with
  the PR link — ok?"). One approval covers exactly the batch it was
  asked for, never future writes.
- Hygiene is best-effort, not a gate. Never block work on a missing
  ticket. Ask once per moment. Record a "no" as `none` and accept it
  permanently.
- Use the tracker tooling available in the session (for example the
  Linear MCP tools). If none is available, record the references the
  user provides and skip creation offers and status checks.

## Sync and commit policy

- Agents may commit and push ONLY control-center documentation:
  `projects/**` (docs; `code/` is gitignored and cannot be committed) and
  `memory/**`. Use `bin/sync.sh push` — it is scoped to those paths.
- Never commit or push inside any repo under `code/` unless the user
  explicitly asks for it in the current session.
- Hooks run `bin/sync.sh pull` at session start and `bin/sync.sh push` at
  session end so the remote always has current goal files.

## Shared machine

Many agents and the user share this machine:

- Do not stop a process you did not start. Never `kill` or `pkill` a dev
  server unless you started that exact process in this session and
  recorded its PID.
- Before you start a dev server, check whether one already answers on
  the expected port. If it does, use it.
- Do not restart a running dev server to fix a problem. Ask the user
  first.
- If you start a long-running process, run it in the background and
  record its PID. Stop only that PID when you finish.

## Scratch files

Write scratch and temporary files to a `.tmp/` directory inside your
current workspace, not to `/tmp`, `$TMPDIR`, or the home directory.
Files outside the workspace are shared with every other session, and
the next agent cannot find them. `.tmp/` is disposable.

## Guidelines

- Code: follow `guidelines/coding.md`, and defer to the conventions of
  the repo you are working in.
- Writing: the guidelines below apply to every reply, summary, doc,
  goal file, and piece of copy. `guidelines/models.md` adds the
  adjustments for each model. `guidelines/SOURCES.md` records where
  each rule comes from.

@guidelines/writing.md

@guidelines/models.md
