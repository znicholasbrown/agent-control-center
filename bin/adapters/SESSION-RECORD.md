# Session record, version 1

Every agent adapter reports its sessions in one format. An adapter writes
one JSON file per session at `.state/harness-sessions/<session_id>.json`. The
status server reads only this format. It also reads old records that have
no `version` field and maps them (see "Old records").

## Fields

The shared writer fills each field that the adapter does not set.
"Adapter" means the adapter supplies the value in the event it sends.

| Field | Type | Meaning | Written by |
|---|---|---|---|
| `version` | `1` | Format version. Readers return nothing for any other value. | shared writer |
| `session_id` | string | The agent's own session id. Also the file name. | adapter |
| `agent` | string | Agent name, for example `claude` or `codex`. Required. | adapter |
| `mode` | `interactive` or `dispatched` | How the session started. Default `interactive`. | adapter |
| `goal` | string or null | `project/goal` when the session runs for a goal. A resume without `ACC_GOAL` keeps it. | adapter |
| `state` | state | Current state (see "State rules"). | shared writer |
| `cwd` | string | Working directory of the session. | adapter |
| `transcript_path` | string or null | Path of the agent's transcript file. | adapter |
| `started_at` | ISO time or null | When the session started. | shared writer |
| `last_activity` | ISO time or null | Time of the last event, other than `note`. | shared writer |
| `notification` | string or null | What the agent asks of the user, while `needs-you`. | adapter |
| `turns` | number | Count of prompts the user sent. | shared writer |
| `turn_started` | ISO time or null | When the current turn started. | shared writer |
| `first_prompt` | string or null | First prompt, shortened. | shared writer |
| `last_prompt` | string or null | Latest prompt, shortened. | shared writer |
| `last_message` | string or null | Last agent reply, shortened. | adapter |
| `title` | string or null | The agent's own name for the session. | adapter |
| `compactions` | number | Count of context compactions. | shared writer |
| `pid` | number or null | Process id of the agent. | adapter |
| `pid_started` | string or null | Start time of that process (`ps -o lstart=`, trailing spaces removed), to detect pid reuse. | adapter |
| `ended_at` | ISO time or null | Set when the session ends. | shared writer |
| `end_reason` | end reason or null | Why the session ended. | adapter |
| `start_source` | string or null | How the session started, for example `startup` or `resume`. | adapter |
| `resume_command` | string or null | Shell command that resumes the session. The folder is shell-quoted when it holds characters other than letters, digits, and `_./+-`. Null when the agent has none. | adapter |

## State rules

Adapters send neutral events. The shared writer sets `state` from them.

| Event | Effect |
|---|---|
| `start` | `state` becomes `idle` |
| `prompt`, `tool`, `compact` | `state` becomes `working` |
| `ask` | `state` becomes `needs-you` |
| `stop` | `state` becomes `waiting` |
| `note` | no change |
| `end` | sets `ended_at` |

The record states are `working`, `needs-you`, `waiting`, and `idle`.
The server adds two more states from liveness: `lost` (the process is
gone, or a session with no process has been silent for 12 hours) and
`ended` (`ended_at` is set). Adapters never write `lost` or `ended`.

## End reasons

`exited`, `cleared`, `logged-out`, `other`. An adapter maps its own
reasons to this set. Use `other` when none fits.

## Session context file

An adapter may write `.state/session-context/<session_id>.txt`. It holds
saved messages as plain text. Each message is a paragraph that starts
with `User:` or `Agent:`. Blank lines can appear inside a message. The
server shows these messages and the summarizer reads them.

## Dispatched sessions

A dispatched session is one that `acc dispatch` starts. The server takes
its state from the dispatch folder, `.state/dispatch/<id>/`, not only
from the session record. The state is `working` while a turn runs,
`needs-you` after a failed turn, and `waiting` otherwise. See
`dashboard/server/dispatch.ts`.

## Old records

A record with no `version` comes from the first Claude-only hook. The
server maps it when it reads the file:

- `agent` defaults to `claude`.
- `last_event` becomes `state`: `Notification` is `needs-you`, `Stop` is
  `waiting`, `UserPromptSubmit`, `PreCompact`, and `PostToolUse` are
  `working`, and anything else is `idle`.
- `end_reason` becomes `exited` (`prompt_input_exit`), `cleared`
  (`clear`), `logged-out` (`logout`), or `other`.
- `resume_command` is `cd <cwd> && claude --resume <session_id>`, with the
  folder quoted as for version 1.

A record with a `version` other than `1`, or a version 1 record with no
`agent`, is ignored.
