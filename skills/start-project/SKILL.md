---
name: start-project
description: Start a new project in the agent-control-center - scaffolds the project directory, clones its repos, and registers it. Use when the user wants to begin a new project or initiative.
---

# /start-project

Resolve the control-center root first. Run the resolver exactly as
written — nothing prepended, nothing appended:

    ~/.config/agent-control-center/resolve

Its output is the center root, called `$CC` below. Substitute that
literal path wherever `$CC` appears in later commands. Do not wrap the
resolver in an assignment or chain it with `&&`: permission allow rules
cannot match past a variable assignment, and every subcommand of a
compound must match, so wrapped forms prompt for approval every time.
(Shell state does not persist between commands, so a variable would not
survive anyway.)
The resolver picks the center you are working inside (nearest
`.control-center` marker walking up from the current directory). There
is no default center: if the resolver fails, you are outside every
center. Ask the user which center to work in, or, if the resolver itself
is missing, run `bin/bootstrap.sh` from a control-center checkout.

## Steps

1. **Gather inputs.** Ask the user, one question at a time, unless they
   already provided the answers:
   - Project name (derive a kebab-case slug from it; confirm the slug).
   - Which repositories to include. Accept remote URLs, or names of
     repos already present in other projects (reuse their remotes).
   - Optionally: an existing project to extend. If given, copy its
     `repos` list as the starting point and record `extends: <slug>`.
   - Project tracking: an existing tracker reference for this work — a
     Linear project, milestone, or parent issue (URL or id). "None" is
     a fine answer; record `tracker: none` and never ask again. If no
     tracker entity exists yet and the session has tracker tooling
     (for example the Linear MCP tools), offer to create one — state
     what you would create and wait for explicit approval; never write
     to a tracker without it (see AGENTS.md, Tracker hygiene).
2. **Check the registry.** Read `$CC/projects/INDEX.md`. If the slug is
   taken, ask for another.
3. **Scaffold.** Create `$CC/projects/<slug>/` with `goals/`,
   `notes/`, and `code/`. Instantiate:
   - `PROJECT.md` from `$CC/templates/PROJECT.md` — fill name, slug,
     today's date, `extends`, the `tracker` block (or `tracker: none`
     if declined; drop optional keys not given), and one `repos` entry
     per repository (name, remote, default branch). Mirror any tracker
     URLs into the Links section for humans. Choose `icon` and `color`
     yourself; do not ask. Pick a Lucide icon whose name fits the
     project's subject (check that it exists at lucide.dev/icons), or a
     custom icon (`<category>/<name>`, such as `brands/<product>`, listed
     in `$CC/icons/index.json`) when one shows the project's product or
     brand better, and a
     color from the list in the template that differs from the other
     active projects where you can. They make the project easy to spot on
     the status page, where the user can change both.
   - `notes/INDEX.md` from `$CC/templates/notes-index.md`.
4. **Clone.** For each repo:
   `git clone --filter=blob:none --config maintenance.auto=false <remote> $CC/projects/<slug>/code/<name>/main`
   Blobless clones keep large repos cheap; file contents download on
   demand. Auto maintenance stays off because in a blobless clone it can
   start on-demand fetches that each start another maintenance run; the
   dashboard runs `git gc` for these clones instead.
5. **Register.** Append a row to `$CC/projects/INDEX.md`:
   `| <slug> | active | <repo names> | <date> |`
6. **Seed the first goal file.** Ask the user what the project is for
   (one or two sentences). Write it into PROJECT.md's Goal section, and
   create `goals/project-setup.md` from the goal template with that text
   and the user's first concrete next steps.
   The setup goal file is unbound: fill only the goal slug, project, and date
   placeholders. Do not add `repo:`, `branch:`, or `worktrees:` lines —
   `bin/wt-new` adds them when a worktree is created for a goal.
7. **Sync.** Run `$CC/bin/sync.sh push`. This commits and pushes ONLY
   control-center docs (`projects/`, `memory/`) — this narrow scope is
   sanctioned; never commit anything under `code/`.
8. **Report.** Tell the user the project path, the repos cloned, and
   suggest `cd $CC/projects/<slug>` for their next session.

## Rules

- Do not create any worktrees yet. Worktrees are created per goal with
  `$CC/bin/wt-new` when editing actually starts.
- If a clone fails, report it, leave the manifest entry in place, and
  continue with the remaining repos — `/resume-project` reconciles later.
- Editing the repo list later = edit `PROJECT.md`'s `repos` frontmatter,
  then `/resume-project` reconciles the clones.
