// One icon per goal status and per action, used by every menu, tab, button,
// and status control, so a status looks the same wherever it appears.
import type { Component } from "vue"
import { Activity, AppWindow, Archive, ArchiveRestore, MessageCircle, MessageSquareText, Settings, Bell, BellRing, Bot, Broom, CircleCheck, CirclePause, CircleQuestionMark, Copy, FilePen, FolderGit2, Keyboard, KeyRound, Layers, Monitor, Moon, RefreshCw, Sun, FolderKanban, FolderPlus, Folders, ListPlus, ListTodo, MessageSquare, MessageSquarePlus, PanelRight, Pencil, Tag, Trash2, Undo2, Link, Search, Unlink, X } from "@lucide/vue"
import CircleCheckSolid from "@/components/icons/CircleCheckSolid.vue"
import TriangleAlertSolid from "@/components/icons/TriangleAlertSolid.vue"

// Active: activity. Paused: pause circle. Done or finished: a filled circle
// with the check cut out. Abandoned: archive. Needs cleanup: a broom, in
// muted text: cleanup is housekeeping, not an alert. Only two things ask for
// attention: a session waiting on you (a bell) and the Needs attention section
// (the filled warning triangle).

/** A goal's status in its goal file. A project's "finished" uses the done icon. */
export const STATUS_ICON: Record<string, Component> = {
  active: Activity, paused: CirclePause, done: CircleCheckSolid, finished: CircleCheckSolid, abandoned: Archive,
}
/** The Goals page sections. Finished covers done and abandoned, so it uses the done icon. */
export const TAB_ICON: Record<string, Component> = {
  active: Activity, paused: CirclePause, cleanup: Broom, finished: CircleCheckSolid,
}
/** A goal's group (lib/format BUCKET), the same icons as the matching tabs. */
export const BUCKET_ICON: Record<string, Component> = {
  inflight: Activity, paused: CirclePause, dangling: Broom, archived: CircleCheckSolid,
}
/** The Worktrees page groups: what each worktree needs next. */
export const WORKTREE_ICON = { unsaved: FilePen, progress: Activity, ready: Broom } satisfies Record<string, Component>
/** The theme menu: light, dark, or follow the system. */
export const THEME_ICON = { light: Sun, dark: Moon, auto: Monitor } satisfies Record<string, Component>
/** A session's state, as menus and lists show it. */
export const SESSION_ICON: Record<string, Component> = {
  "needs-you": Bell, waiting: Bell, working: Activity, idle: CirclePause, lost: CircleQuestionMark, ended: CircleCheck,
}
/** A session waiting on you: the one row state that asks for attention. */
export const WAITING_ICON = Bell
export const ACTION_ICON = {
  details: PanelRight, goal: ListTodo, worktree: FolderGit2, project: FolderKanban, copy: Copy, remove: Trash2,
  refresh: RefreshCw, shortcuts: Keyboard, newProject: FolderPlus, newGoal: ListPlus, newSession: MessageSquarePlus, session: MessageSquare, rename: Pencil, autoTitle: Undo2,
  attach: Link, detach: Unlink, archive: Archive, unarchive: ArchiveRestore, close: X, searchSessions: Search,
} satisfies Record<string, Component>

/** Each page's icon: the sidebar and the page title both use it. */
export const VIEW_ICON: Record<string, Component> = {
  queue: Layers, attention: TriangleAlertSolid, goals: ListTodo, worktrees: FolderGit2, releases: Tag, focus: MessageCircle, projects: Folders, settings: Settings,
  session: Bot, "session-new": MessageSquarePlus,
}
/** Sections of the Settings page. */
export const SETTINGS_ICON = { notifications: BellRing, summaries: MessageSquareText, signIn: KeyRound, app: AppWindow }
