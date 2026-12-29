// Unit tests for the pure functions of dashboard/server.
// Run: tests/server-unit.test.sh (node --test tests/server-unit.test.ts)
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  appendItems, closeStale, createDispatch, dispatchDir, listDispatches, lockState, processStart, pruneDispatches,
  readItems, readLock, readMeta, releaseLock, setIsolated, takeLock, goalDispatches, updateMeta, viewDispatch, writeLock, writeMeta,
} from "../dashboard/server/dispatch.ts";
import type { DispatchMeta, DispatchView } from "../dashboard/server/dispatch.ts";
import type { ChatEvent } from "../dashboard/server/chat.ts";
import type { ChatItem } from "../dashboard/server/dispatch-types.ts";
import {
  attachedGoals, chatDir, createChat, deleteChat, listChats, loadChat, migrateDispatches, readChat, storeChat, updateChat,
} from "../dashboard/server/chat.ts";
import {
  changedFiles, decodeText, fileDiff, imageType, projectDocs, resolveChatPath, resolveProjectPath, searchFiles, sessionRoots,
} from "../dashboard/server/chat-files.ts";
import { ASKED, chatPrompt, HARNESSES } from "../dashboard/server/harness.ts";
import { archivedNow, snoozedUntil, snoozeTime, turnAfter } from "../dashboard/server/queue-state.ts";
import { credentialVar, loginError, loginPrompt } from "../dashboard/server/login.ts";
import { Center, unansweredCount } from "../dashboard/server/scan.ts";
import { noticeOf, NoticeWatch } from "../dashboard/server/notices.ts";
import { readSessionRecord } from "../dashboard/server/session-record.ts";
import { migrateStateDirs } from "../dashboard/server/state-dirs.ts";
import { followNote, sessionNote } from "../dashboard/server/session-note.ts";
import { shellWriteTargets } from "../dashboard/server/shell-writes.ts";
import { firstLine as resultFirstLine } from "../dashboard/web-src/src/lib/subagents.ts";
import { listSubagents, readIndex, readSubagent, refreshIndex } from "../dashboard/server/transcript-index.ts";
import { worktreeOf } from "../dashboard/server/worktree-of.ts";
import { parseTranscript, withTerminalTurns } from "../dashboard/server/chat-transcript.ts";
import { chatTerminal, takeOver } from "../dashboard/server/terminal.ts";
import {
  firstLine, goalWorktrees, iso, normalizeStatus, parseFrontmatter, parseTime, pySplitLines, pyStrip, section,
} from "../dashboard/server/util.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY = 86400;

test("goalWorktrees reads the worktrees: list, not the old worktree: key", () => {
  const fm = (t: string) => parseFrontmatter(`---\n${t}\n---\n`);
  assert.deepEqual(goalWorktrees(fm("worktrees:\n  - code/a/x\n  - 'code/b/x'\n  - code/a/x\n  - none")), ["code/a/x", "code/b/x"]);
  assert.deepEqual(goalWorktrees(fm("worktrees: []")), []);
  assert.deepEqual(goalWorktrees(fm("worktrees: code/a/x")), ["code/a/x"]);
  assert.deepEqual(goalWorktrees(fm("worktree: code/a/x")), []);
});

test("parseFrontmatter reads scalars, lists of maps, and nested maps", () => {
  const fm = parseFrontmatter([
    "---",
    'name: "Demo"  # a comment',
    "status: active # set by hand",
    "# a commented line",
    "repos:",
    "  - name: repo",
    "    remote: git@github.com:a/b.git",
    "  - plain",
    "tracker:",
    "  type: linear",
    "empty:",
    "list: []",
    "nothing: ~",
    "---",
    "body: not frontmatter",
  ].join("\n"));
  assert.deepEqual(fm, {
    name: "Demo", status: "active",
    repos: [{ name: "repo", remote: "git@github.com:a/b.git" }, "plain"],
    tracker: { type: "linear" }, empty: null, list: [], nothing: null,
  });
  assert.equal(JSON.stringify(Object.keys(fm)), JSON.stringify(["name", "status", "repos", "tracker", "empty", "list", "nothing"]));
});

test("parseFrontmatter needs an opening --- line", () => {
  assert.deepEqual(parseFrontmatter("name: x\n"), {});
  assert.deepEqual(parseFrontmatter(""), {});
});

test("normalizeStatus keeps the leading word", () => {
  assert.equal(normalizeStatus("Active (waiting on review)"), "active");
  assert.equal(normalizeStatus("in-review"), "in-review");
  assert.equal(normalizeStatus(""), "unknown");
  assert.equal(normalizeStatus(null), "unknown");
  assert.equal(normalizeStatus("42"), "unknown");
  assert.equal(normalizeStatus([]), "unknown");
});

test("section extracts a body without HTML comments, case-insensitively", () => {
  const text = "# T\n\n## Goal\n\n<!-- hint -->\n1. Ship it.\n\n## next steps\n- a\n";
  assert.equal(section(text, "Goal"), "1. Ship it.");
  assert.equal(section(text, "Next steps"), "- a");
  assert.equal(section(text, "Outcome"), "");
  assert.equal(firstLine(section(text, "Goal")), "Ship it.");
  assert.equal(firstLine("\n\n- item\n"), "item");
});

test("parseTime handles dates, offsets, and junk like the original scanner", () => {
  const cases: [string, string | null][] = [
    ["2026-12-01", "2026-12-01T00:00:00+00:00"],
    ["2026-12-01T10:00:00Z", "2026-12-01T10:00:00+00:00"],
    ["2026-12-01T10:00:00+02:00", "2026-12-01T08:00:00+00:00"],
    ["2026-12-01 10:00", "2026-12-01T10:00:00+00:00"],
    ["2026-12-01T10:00:00.999999Z", "2026-12-01T10:00:00+00:00"],
    ["20261201T100000Z", "2026-12-01T10:00:00+00:00"],
    ["2026-12-01junk", "2026-12-01T00:00:00+00:00"],
    ["junk", null],
    ["", null],
  ];
  for (const [s, want] of cases) assert.equal(iso(parseTime(s)), want, s);
  assert.equal(parseTime(null), null);
});

test("Python string helpers", () => {
  assert.equal(pyStrip("\x1fa b\x1f\n"), "a b");
  assert.deepEqual(pySplitLines("a\r\nb\n\nc\n"), ["a", "b", "", "c"]);
  assert.deepEqual(pySplitLines("a\nb", true), ["a\n", "b"]);
  assert.deepEqual(pySplitLines(""), []);
});

test("classify a synthetic goal", () => {
  const center = new Center(ROOT);
  const project = { slug: "p", status: "active" };
  const recent = iso(Date.now() / 1000 - DAY);
  const goal = (over: object) => ({ status: "active", status_raw: "active", last_activity: recent, ...over });
  const wt = (merge: object, extra: object = {}) => ({ id: "p/r/w", repo: "r", name: "w", missing: false, merge, cleanup: { safe: true }, ...extra });

  assert.deepEqual(center.classify(goal({}), project, [], [], []), ["inflight", []]);
  assert.deepEqual(center.classify(goal({ status: "paused" }), project, [], [], []), ["paused", []]);

  const [b1, r1] = center.classify(goal({}), project, [wt({ state: "merged", label: "Merged into main" }, { pr: { number: 7 } })], [], []);
  assert.equal(b1, "dangling");
  assert.deepEqual(r1, [{ code: "merged-not-done", text: "Merged into main (PR #7)" }]);

  const [b2, r2] = center.classify(goal({ status: "done" }), project, [wt({ state: "merged" })], [], []);
  assert.equal(b2, "archived");
  assert.equal(r2[0].code, "done-worktree");

  const [b3, r3] = center.classify(goal({ status: "weird", status_raw: "weird" }), project, [], [], []);
  assert.equal(b3, "inflight");
  assert.equal(r3[0].code, "unknown-status");

  const old = iso(Date.now() / 1000 - 20 * DAY);
  const [b4, r4] = center.classify(goal({ last_activity: old }), project, [], [], []);
  assert.equal(b4, "dangling");
  assert.deepEqual(r4, [{ code: "stale", text: "No activity for 20 days" }]);

  const [b5, r5] = center.classify(goal({}), project, [], ["code/r/gone"], [{ state: "lost", id: "abcdef0123" }]);
  assert.equal(b5, "dangling");
  assert.deepEqual(r5.map((r) => r.code), ["worktree-missing", "session-lost"]);
  const [, r6] = center.classify(goal({}), project, [wt({})], [], [{ state: "lost", id: "abcdef0123" }]);
  assert.deepEqual(r6, [{ code: "session-lost", text: "Session abcdef01 stopped without saving" }]);

  assert.equal(center.classify(goal({}), { slug: "p", status: "done" }, [], [], [])[0], "archived");

  // Several worktrees: merged-not-done only when all are merged, and each reason names its worktree.
  const w2 = (merge: object, extra: object = {}) => wt(merge, { id: "p/s/w", repo: "s", ...extra });
  const [b7, r7] = center.classify(goal({}), project, [wt({ state: "merged", label: "Merged" }), w2({ state: "pushed" })], [], []);
  assert.deepEqual([b7, r7], ["inflight", []]);
  const [, r8] = center.classify(goal({}), project, [wt({ state: "merged", label: "Merged" }), w2({ state: "merged", label: "Merged" }, { pr: { number: 3 } })], [], []);
  assert.deepEqual(r8.map((r) => r.text), ["r/w: Merged", "s/w: Merged (PR #3)"]);
  const [, r9] = center.classify(goal({ status: "done" }), project, [wt({}), w2({}, { cleanup: { safe: false, reason: "2 commits not pushed" } })], [], []);
  assert.deepEqual(r9.map((r) => r.text), ["r/w: Worktree still on disk", "s/w: Worktree has work not on the remote: 2 commits not pushed"]);
});

test("firstParagraph joins wrapped lines and stops at the next item", async () => {
  const { firstParagraph } = await import("../dashboard/server/util.ts");
  assert.equal(firstParagraph("Give the template a view\nof all work.\n\nSecond paragraph."), "Give the template a view of all work.");
  assert.equal(firstParagraph("1. Rebuild per the plan\n   (decided in an interview).\n2. Next item."), "Rebuild per the plan (decided in an interview).");
  assert.equal(firstParagraph("- one\n- two"), "one");
  assert.equal(firstParagraph(""), "");
});

test("icon sanitize refuses script, entities, and outside links; adds a viewBox", async () => {
  const { sanitize } = await import("../dashboard/server/icons.ts");
  const ok = (s: string) => { const r = sanitize(s); assert.ok("svg" in r, JSON.stringify(r)); return (r as { svg: string }).svg };
  const skip = (s: string) => { const r = sanitize(s); assert.ok("skip" in r, `expected skip: ${s}`); return (r as { skip: string }).skip };
  assert.match(ok('<svg width="16" height="16"><path d="M0 0"/></svg>'), /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 16 16"/);
  assert.doesNotMatch(ok('<svg viewBox="0 0 1 1" onload="alert(1)"><path onclick=\'x()\' d="M0"/></svg>'), /on(load|click)/);
  skip('<svg><script>alert(1)</script></svg>');
  skip('<svg><foreignObject><div/></foreignObject></svg>');
  skip('<!DOCTYPE svg [<!ENTITY x "y">]><svg>&x;</svg>');
  skip('<svg><image href="https://example.com/a.png"/></svg>');
  skip('<svg><a href="javascript:alert(1)"><path/></a></svg>');
  skip('<svg><rect style="fill:url(https://x/y)"/></svg>');
  ok('<?xml version="1.0"?><svg viewBox="0 0 1 1"><use href="#a"/><path id="a"/></svg>');
  skip("<html></html>");
});

test("icon isMono: neutral one-color shapes take the project color, brand colors stay", async () => {
  const { isMono, iconName } = await import("../dashboard/server/icons.ts");
  assert.equal(isMono('<svg><path fill="currentColor"/></svg>'), true);
  assert.equal(isMono('<svg fill="none"><path fill="#030615"/></svg>'), true);   // near black
  assert.equal(isMono('<svg><path/></svg>'), true);                               // no color: black
  assert.equal(isMono('<svg><path fill="#FF6A00"/></svg>'), false);               // one brand color
  assert.equal(isMono('<svg><path fill="#000"/><path fill="#2AC769"/></svg>'), false);
  assert.equal(isMono('<svg><linearGradient/><path/></svg>'), false);
  assert.equal(iconName("Tool-AWS_color.svg"), "tool-aws-color");
  assert.equal(iconName("c++.svg"), "cplusplus");
});

test("icon sync copies sets from main clones, skips unsafe files, and validates refs", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { syncIcons, readIndex, iconExists, iconFile } = await import("../dashboard/server/icons.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-icons-"));
  try {
    const src = path.join(root, "projects", "p", "code", "ui", "main");
    fs.mkdirSync(path.join(src, "icons"), { recursive: true });
    fs.mkdirSync(path.join(src, ".git"));
    fs.writeFileSync(path.join(src, "icons", "Logo.svg"), '<svg viewBox="0 0 1 1"><path fill="#f60"/><path fill="#06f"/></svg>');
    fs.writeFileSync(path.join(src, "icons", "flow.svg"), '<svg viewBox="0 0 1 1"><path fill="currentColor"/></svg>');
    fs.writeFileSync(path.join(src, "icons", "copy.svg"), '<svg viewBox="0 0 1 1"><path fill="currentColor"/></svg>'); // same bytes as flow; the first name wins
    fs.writeFileSync(path.join(src, "icons", "bad.svg"), "<svg><script/></svg>");
    fs.writeFileSync(path.join(src, "icons", "banner-bg.svg"), '<svg viewBox="0 0 1 1"/>');
    fs.mkdirSync(path.join(root, "icons"));
    fs.writeFileSync(path.join(root, "icons", "sets.json"), JSON.stringify({ sets: [
      { id: "brand", label: "Brand", sources: [{ repo: "ui", path: "icons", exclude: ["*-bg.svg"] }, { repo: "gone", path: "x" }] },
    ] }));
    const r = syncIcons(root);
    assert.deepEqual(r.sets, [{ id: "brand", count: 2 }]);
    assert.deepEqual(r.missing, ["brand: gone/x"]);
    assert.equal(r.skipped.length, 1);
    assert.deepEqual(readIndex(root).sets[0].icons.map((i) => [i.name, i.mono]).sort(), [["copy", true], ["logo", false]].sort());
    assert.equal(iconExists(root, "brand/logo"), true);
    assert.equal(iconExists(root, "brand/../sets"), false);
    assert.equal(iconFile(root, "brand", "..%2Fsets.svg"), null);
    assert.equal(iconFile(root, "..", "sets.json"), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("icon sources: include, strip, prefix, name, center folders, and first name wins", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { syncIcons, readIndex, stripPart } = await import("../dashboard/server/icons.ts");
  assert.equal(stripPart("toolbox", "tool-"), "toolbox");
  assert.equal(stripPart("tool-airflow-color", "-color"), "tool-airflow");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-icons-"));
  const svg = (fill: string) => `<svg viewBox="0 0 1 1"><path fill="${fill}"/></svg>`;
  try {
    const clone = path.join(root, "projects", "p", "code", "ui", "main");
    fs.mkdirSync(path.join(clone, "kinds"), { recursive: true });
    fs.mkdirSync(path.join(clone, ".git"));
    fs.writeFileSync(path.join(clone, "kinds", "tool-airflow-color.svg"), svg("#017cee"));
    fs.writeFileSync(path.join(clone, "kinds", "tool-github-color.svg"), svg("#181717"));
    fs.writeFileSync(path.join(clone, "kinds", "table.svg"), svg("#000"));
    fs.writeFileSync(path.join(clone, "kinds", "logo-mark__dark.svg"), svg("#123456"));
    fs.writeFileSync(path.join(clone, "favicon.svg"), svg("#654321"));
    fs.mkdirSync(path.join(root, "icons", "added", "brands"), { recursive: true });
    fs.writeFileSync(path.join(root, "icons", "added", "brands", "airflow.svg"), svg("#ff0000"));
    fs.writeFileSync(path.join(root, "icons", "sets.json"), JSON.stringify({ sets: [
      { id: "general", label: "General", icon: "shapes", sources: [{ repo: "ui", path: "kinds", exclude: ["tool-*", "logo-*"] }] },
      { id: "brands", label: "Brands", sources: [
        { path: "icons/added/brands" },
        { repo: "ui", path: "kinds", include: ["tool-*"], strip: ["tool-", "-color"] },
        { repo: "ui", path: "kinds", include: ["logo-*"], strip: ["logo"], prefix: "acme" },
        { repo: "ui", path: "favicon.svg", name: "acme" },
        { path: "../outside" },
      ] },
    ] }));
    const r = syncIcons(root);
    const names = Object.fromEntries(readIndex(root).sets.map((s) => [s.id, s.icons.map((i) => i.name)]));
    assert.deepEqual(names, { general: ["table"], brands: ["acme", "acme-mark-dark", "airflow", "github"] });
    assert.deepEqual(r.duplicates, ["brands/airflow: kept the first, left out tool-airflow-color.svg"]);
    assert.deepEqual(r.missing, ["brands: ../outside"]);
    assert.equal(readIndex(root).sets[0].icon, "shapes");     // the category's button icon reaches the page
    assert.equal(fs.readFileSync(path.join(root, "icons", "brands", "airflow.svg"), "utf8").includes("#ff0000"), true);
    assert.equal(r.skipped.length, 0);   // icons/added/ is not reported as an unknown category
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ticketLink places URLs, bare ids, and GitHub numbers by the project's tracker", async () => {
  const { ticketLink, ticketLinks } = await import("../dashboard/server/tickets.ts");
  const linear = { type: "linear", project: "https://linear.app/acme/project/x-123" };
  const github = { type: "github", project: "https://github.com/acme/tool/issues" };
  const jira = { type: "jira", project: "https://acme.atlassian.net/jira/software/projects/OPS" };
  assert.equal(ticketLink("none", linear), null);
  assert.equal(ticketLink(undefined, linear), null);
  assert.deepEqual(ticketLink("https://linear.app/acme/issue/ENG-7/some-title", "none"), { url: "https://linear.app/acme/issue/ENG-7/some-title", label: "ENG-7", kind: "linear" });
  assert.deepEqual(ticketLink("ENG-7", linear), { url: "https://linear.app/acme/issue/ENG-7", label: "ENG-7", kind: "linear" });
  assert.deepEqual(ticketLink("ENG-7", undefined, "acme"), { url: "https://linear.app/acme/issue/ENG-7", label: "ENG-7", kind: "linear" });
  assert.deepEqual(ticketLink("ENG-7", undefined), { url: null, label: "ENG-7", kind: null });
  assert.deepEqual(ticketLink("OPS-3", jira), { url: "https://acme.atlassian.net/browse/OPS-3", label: "OPS-3", kind: "jira" });
  assert.deepEqual(ticketLink("#42", github), { url: "https://github.com/acme/tool/issues/42", label: "tool#42", kind: "github" });
  assert.deepEqual(ticketLink("acme/other#5", linear), { url: "https://github.com/acme/other/issues/5", label: "acme/other#5", kind: "github" });
  assert.deepEqual(ticketLink("https://github.com/acme/tool/pull/9", "none"), { url: "https://github.com/acme/tool/pull/9", label: "tool#9", kind: "github" });
  assert.deepEqual(ticketLink("http://example.com/x", "none"), { url: null, label: "http://example.com/x", kind: null });
  assert.deepEqual(ticketLinks("ENG-1, ENG-2", linear).map((l) => l.url), ["https://linear.app/acme/issue/ENG-1", "https://linear.app/acme/issue/ENG-2"]);
  assert.deepEqual(ticketLinks("none", linear), []);
});

test("parseSummary reads the two lines, whatever the model wraps them in", async () => {
  const { parseSummary } = await import("../dashboard/server/summarizer.ts");
  assert.deepEqual(parseSummary("Doing: Fix the login test\nNeeds you: Approve the PR"),
    { doing: "Fix the login test", needs_you: "Approve the PR", asks: null });
  assert.deepEqual(parseSummary("Sure!\n\n**Doing:** \"Fix the login test.\"\n- Needs You: Choose a branch name.\n"),
    { doing: "Fix the login test", needs_you: "Choose a branch name", asks: null });
  assert.deepEqual(parseSummary("no format here"), { doing: null, needs_you: null, asks: null });
});

test("parseSummary reads the Asks line", async () => {
  const { parseSummary } = await import("../dashboard/server/summarizer.ts");
  assert.equal(parseSummary("Doing: x\nNeeds you: Answer y\nAsks: yes").asks, true);
  assert.equal(parseSummary("Doing: x\nNeeds you: Review z\nAsks: No").asks, false);
  assert.equal(parseSummary("Doing: x\nNeeds you: Review z").asks, null);
  assert.equal(parseSummary("- Asks : YES\nDoing: x").asks, true);
});

test("snooze rule: each shape reads back, other settings stay, bad shapes are refused", async () => {
  const { readSettings, setSnoozeRule, snoozeRule } = await import("../dashboard/server/settings.ts");
  const { setSummarizer } = await import("../dashboard/server/summarizer.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-set-"));
  try {
    assert.equal(snoozeRule(root), null);
    setSummarizer(root, { command: "my-cli" });
    for (const rule of ["1h", "3h", "1d", "mon10", { at: "2026-12-28T09:00:00.000Z" }]) {
      assert.equal(setSnoozeRule(root, rule), true);
      assert.deepEqual(snoozeRule(root), rule);
    }
    assert.deepEqual(readSettings(root).summarizer, { command: "my-cli" });
    for (const bad of [undefined, null, "", "2h", 1, [], {}, { at: "" }, { at: "soon" }, { at: 5 }]) {
      assert.equal(setSnoozeRule(root, bad), false, JSON.stringify(bad));
    }
    assert.deepEqual(snoozeRule(root), { at: "2026-12-28T09:00:00.000Z" });
    setSummarizer(root, { enabled: false });
    assert.deepEqual(snoozeRule(root), { at: "2026-12-28T09:00:00.000Z" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("resolveCommand: a setting wins, enabled false turns summaries off", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { resolveCommand, setSummarizer } = await import("../dashboard/server/summarizer.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-sum-"));
  const PATH = process.env.PATH;
  try {
    process.env.PATH = "";
    assert.deepEqual(resolveCommand(root), { command: null, source: "none" });
    setSummarizer(root, { command: "  my-cli --fast " });
    assert.deepEqual(resolveCommand(root), { command: "my-cli --fast", source: "settings" });
    setSummarizer(root, { enabled: false });
    assert.deepEqual(resolveCommand(root), { command: null, source: "off" });
    setSummarizer(root, { enabled: true });
    assert.deepEqual(resolveCommand(root), { command: "my-cli --fast", source: "settings" });
    setSummarizer(root, { command: null });
    assert.deepEqual(resolveCommand(root), { command: null, source: "none" });
  } finally {
    process.env.PATH = PATH;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("runSummarizer feeds the prompt on stdin and parses the reply", async () => {
  const { runSummarizer } = await import("../dashboard/server/summarizer.ts");
  const ok = await runSummarizer(`grep -q "Messages:" && printf 'Doing: A\\nNeeds you: B\\n'`, "User: hi");
  assert.equal(ok.ok, true);
  assert.equal(ok.doing, "A");
  assert.equal(ok.needs_you, "B");
  const bad = await runSummarizer("echo nope; exit 3", "x");
  assert.equal(bad.ok, false);
  assert.match(bad.error ?? "", /^exit 3/);
});

test("createProject writes the docs, clones each repo, and pushes", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const cp = await import("node:child_process");
  const { createProject, validate } = await import("../dashboard/server/new-project.ts");
  const { parseFrontmatter } = await import("../dashboard/server/util.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-new-"));
  try {
    fs.mkdirSync(path.join(root, "projects"));
    fs.writeFileSync(path.join(root, "projects", "INDEX.md"), "| Slug | Status | Repos | Updated |\n|---|---|---|---|\n");
    fs.cpSync(path.resolve("templates"), path.join(root, "templates"), { recursive: true });
    fs.mkdirSync(path.join(root, "bin"));
    fs.writeFileSync(path.join(root, "bin", "sync.sh"), "#!/bin/sh\necho pushed\n", { mode: 0o755 });
    // A local repo whose default branch is "trunk".
    const src = path.join(root, "src-repo");
    cp.execFileSync("git", ["init", "-q", "-b", "trunk", src]);
    cp.execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"]);
    const center = { root } as any;

    assert.throws(() => validate(center, { name: "", slug: "x" }), /project name/);
    assert.throws(() => validate(center, { name: "X", slug: "Bad Slug" }), /slug/);
    assert.throws(() => validate(center, { name: "X", slug: "x", repos: [{ remote: "--upload-pack=evil" }] }), /Not a git remote/);

    const steps: string[] = [];
    const r = await createProject(center, {
      name: "New thing", slug: "new-thing", goal: "Ship it.", tracker: "https://linear.app/acme/project/abc",
      repos: [{ remote: `file://${src}` }, { name: "gone", remote: `file://${root}/missing` }],
    }, (step, st) => steps.push(`${step}:${st}`));
    assert.deepEqual(r.cloned, ["src-repo"]);
    assert.equal(r.failed[0].repo, "gone");
    assert.equal(r.pushed, true);
    assert.deepEqual(steps, ["write:running", "write:done", "clone:src-repo:running", "clone:src-repo:done",
      "clone:gone:running", "clone:gone:blocked", "push:running", "push:done"]);

    const dir = path.join(root, "projects", "new-thing");
    const fm = parseFrontmatter(fs.readFileSync(path.join(dir, "PROJECT.md"), "utf8"));
    assert.equal(fm.name, "New thing");
    assert.equal(fm.tracker.type, "linear");
    assert.deepEqual(fm.repos.map((x: any) => [x.name, x.default_branch]), [["src-repo", "trunk"], ["gone", "main"]]);
    assert.ok(fs.existsSync(path.join(dir, "code", "src-repo", "main", ".git")));
    assert.match(fs.readFileSync(path.join(dir, "goals", "project-setup.md"), "utf8"), /Ship it\./);
    assert.match(fs.readFileSync(path.join(root, "projects", "INDEX.md"), "utf8"), /\| \[new-thing\]\(new-thing\/PROJECT\.md\) \| active \| src-repo, gone \|/);
    assert.throws(() => validate(center, { name: "X", slug: "new-thing" }), /exists/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("createGoal writes the goal file with bin/goal-new and pushes", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { createGoal, validate } = await import("../dashboard/server/new-goal.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-goal-"));
  try {
    fs.mkdirSync(path.join(root, "projects", "demo"), { recursive: true });
    fs.writeFileSync(path.join(root, "projects", "demo", "PROJECT.md"), "---\nname: Demo\n---\n");
    fs.cpSync(path.resolve("templates"), path.join(root, "templates"), { recursive: true });
    fs.mkdirSync(path.join(root, "bin"));
    fs.copyFileSync(path.resolve("bin", "goal-new"), path.join(root, "bin", "goal-new"));
    fs.chmodSync(path.join(root, "bin", "goal-new"), 0o755);
    fs.writeFileSync(path.join(root, "bin", "sync.sh"), "#!/bin/sh\necho pushed\n", { mode: 0o755 });
    const center = { root } as any;
    const good = { project: "demo", slug: "fix-login", name: "Fix login" };

    assert.throws(() => validate(center, { ...good, project: "nope" }), /No project nope/);
    assert.throws(() => validate(center, { ...good, name: "  " }), /name/);
    assert.throws(() => validate(center, { ...good, slug: "a/b" }), /file name/);
    assert.throws(() => validate(center, { ...good, slug: "-x" }), /file name/);
    assert.throws(() => validate(center, { ...good, ticket: "a\nb" }), /one line/);
    assert.doesNotThrow(() => validate(center, good));

    const steps: string[] = [];
    const r = await createGoal(center, { ...good, description: "Users land on the home page.", ticket: "ENG-1" },
      (step, st) => steps.push(`${step}:${st}`));
    assert.deepEqual(r, { id: "demo/fix-login", pushed: true, push_error: null });
    assert.deepEqual(steps, ["write:running", "write:done", "push:running", "push:done"]);
    const text = fs.readFileSync(path.join(root, "projects", "demo", "goals", "fix-login.md"), "utf8");
    assert.match(text, /^# Fix login$/m);
    assert.match(text, /^Users land on the home page\.$/m);
    assert.match(text, /^ticket: ENG-1$/m);
    assert.throws(() => validate(center, good), /already exists/);

    fs.writeFileSync(path.join(root, "bin", "sync.sh"), "#!/bin/sh\necho first\necho no network\nexit 1\n", { mode: 0o755 });
    const failed: string[] = [];
    const r2 = await createGoal(center, { ...good, slug: "second" }, (step, st) => failed.push(`${step}:${st}`));
    assert.equal(r2.pushed, false);
    assert.match(r2.push_error ?? "", /no network/);
    assert.deepEqual(failed, ["write:running", "write:done", "push:running", "push:blocked"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("goalTitle takes the goal, else a heading that is not the slug, else the slug", async () => {
  const { goalTitle } = await import("../dashboard/server/scan.ts");
  const doc = (heading: string, goal: string) => `---\nstatus: active\n---\n\n# ${heading}\n\n## Goal\n\n${goal}\n\n## Next steps\n\nx\n`;
  assert.equal(goalTitle(doc("Fix login", "Users land on home."), "fix-login"), "Users land on home.");
  assert.equal(goalTitle(doc("Fix login", "<!-- What this goal is trying to achieve. -->"), "fix-login"), "Fix login");
  assert.equal(goalTitle(doc("fix-login", ""), "fix-login"), "fix-login");
  assert.equal(goalTitle("---\nstatus: active\n---\nBody\n", "fix-login"), "fix-login");
});

test("parseContext splits saved messages by speaker and keeps blank lines inside a message", async () => {
  const { parseContext } = await import("../dashboard/server/summarizer.ts");
  const text = "User: Fix the login test.\n\nAgent: Done.\n\nThe fixture changed.\n\nUser: Open a PR?\n\nAgent: Which branch?";
  assert.deepEqual(parseContext(text), [
    { who: "user", text: "Fix the login test." },
    { who: "agent", text: "Done.\n\nThe fixture changed." },
    { who: "user", text: "Open a PR?" },
    { who: "agent", text: "Which branch?" },
  ]);
  assert.deepEqual(parseContext(""), []);
});

test("readSessionRecord reads a version 1 record", () => {
  const rec = {
    version: 1, session_id: "c1", agent: "codex", mode: "dispatched", goal: "demo/fix",
    state: "needs-you", cwd: "/w", transcript_path: "/t.jsonl",
    started_at: "2026-01-01T00:00:00Z", last_activity: "2026-01-01T00:01:00Z",
    notification: "Approve?", turns: 4, turn_started: "2026-01-01T00:00:30Z",
    first_prompt: "a", last_prompt: "b", last_message: "c", title: "T", compactions: 2,
    pid: 123, pid_started: "Mon Jan  1 00:00:00 2026",
    ended_at: null, end_reason: null, start_source: "startup", resume_command: "codex resume c1",
  };
  assert.deepEqual(readSessionRecord(rec, "other"), rec);
});

test("readSessionRecord maps old Claude records", () => {
  const events: Record<string, string> = {
    Notification: "needs-you", Stop: "waiting", UserPromptSubmit: "working",
    PreCompact: "working", PostToolUse: "working", SessionStart: "idle",
  };
  for (const [ev, state] of Object.entries(events)) {
    const r = readSessionRecord({ session_id: "s1", cwd: "/w", last_event: ev }, "x")!;
    assert.equal(r.state, state, ev);
    assert.equal(r.agent, "claude");
    assert.equal(r.version, 1);
    assert.equal(r.resume_command, "cd /w && claude --resume s1");
  }
  const reasons: Record<string, string> = { prompt_input_exit: "exited", clear: "cleared", logout: "logged-out", whatever: "other" };
  for (const [old, neutral] of Object.entries(reasons)) {
    assert.equal(readSessionRecord({ session_id: "s1", end_reason: old }, "x")!.end_reason, neutral, old);
  }
  assert.equal(readSessionRecord({ session_id: "s1", agent: "other" }, "x")!.agent, "other");
  assert.equal(readSessionRecord({ session_id: "s1", cwd: "/my dir/it's" }, "x")!.resume_command,
    "cd '/my dir/it'\\''s' && claude --resume s1");
});

test("readSessionRecord rejects junk", () => {
  assert.equal(readSessionRecord(null, "x"), null);
  assert.equal(readSessionRecord([], "x"), null);
  assert.equal(readSessionRecord("text", "x"), null);
  assert.equal(readSessionRecord({ version: 1, session_id: "s1", state: "idle" }, "x"), null);
  assert.equal(readSessionRecord({ version: 2, session_id: "s1", agent: "codex" }, "x"), null);
});

test("readSessionRecord takes the id from the file name when missing", () => {
  assert.equal(readSessionRecord({ cwd: "/w" }, "from-file")!.session_id, "from-file");
  assert.equal(readSessionRecord({ version: 1, agent: "codex" }, "from-file")!.session_id, "from-file");
});

function fixtureLines(name: string): string[] {
  return fs.readFileSync(path.join(ROOT, "tests/fixtures/dispatch", name), "utf8").split("\n").filter(Boolean);
}

function parseAll(harness: string, name: string) {
  const h = HARNESSES[harness];
  const items: unknown[] = [];
  let sessionId: string | undefined;
  let tokens: unknown;
  for (const l of fixtureLines(name)) {
    const u = h.parseLine(l);
    items.push(...u.items);
    sessionId = u.sessionId ?? sessionId;
    tokens = u.tokens ?? tokens;
  }
  return { items, sessionId, tokens };
}

test("a notice comes when a turn ends or a session starts to need the user", () => {
  const w = new NoticeWatch();
  const row = (id: string, state: string, dispatch: { id: string } | null = null) => ({ id, state, dispatch });
  const ids = (rows: ReturnType<typeof row>[]) => w.changed(rows).map((r) => r.id);
  assert.deepEqual(ids([row("a", "waiting"), row("b", "needs-you"), row("d1", "working", { id: "d1" })]), [], "the first scan only sets the start");
  assert.deepEqual(ids([row("a", "working"), row("b", "working"), row("new", "waiting"), row("thread", "working", { id: "d1" })]), []);
  assert.deepEqual(ids([row("a", "waiting"), row("b", "needs-you"), row("new", "waiting"), row("thread", "waiting", { id: "d1" })]), ["a", "b", "thread"]);
  assert.deepEqual(ids([row("a", "waiting"), row("b", "needs-you"), row("new", "idle"), row("thread", "ended", { id: "d1" })]), []);
  w.reset();
  assert.deepEqual(ids([row("a", "needs-you")]), []);
});

test("a notice says how the turn ended, and a stopped turn gives none", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-notice-"));
  const chat = createChat(root, "p", "Login work");
  const id = "aaaaaaaa-0000-0000-0000-0000000000e1";
  createDispatch(root, { dispatch_id: id, agent: "claude", model: null, cwd: "/x", chat_id: chat.chat_id, session_id: id, created_at: "2026-12-14T10:00:00Z" });
  const at = "2026-12-14T10:00:01Z";
  const row = (d: object = {}) => ({ id, chat_id: chat.chat_id, agent: "claude", mode: "dispatched", state: "waiting", dispatch: { id, failed: false, asks: false, ...d } });
  const end = (ok: boolean, error?: string): ChatItem => ({ type: "turn_end", at, ok, exit_code: ok ? 0 : 1, tokens: null, ...(error ? { error } : {}) });
  const base = { session: chat.chat_id, agent: "claude", title: "Login work", terminal: false };
  appendItems(root, id, [{ type: "user", text: "a", at }, { type: "agent", text: "All done.", at }, end(true)]);
  assert.deepEqual(noticeOf(root, row()), { ...base, kind: "finished", text: "All done." });
  appendItems(root, id, [{ type: "user", text: "b", at }, end(false, "boom")]);
  assert.deepEqual(noticeOf(root, row({ failed: true })), { ...base, kind: "failed", text: "boom" });
  appendItems(root, id, [{ type: "user", text: "c", at }, { type: "question", at, questions: [{ question: "Which?", header: "", multi: false, choices: [] }] }, end(true)]);
  assert.deepEqual(noticeOf(root, row({ asks: true })), { ...base, kind: "question", text: "Which?" });
  appendItems(root, id, [{ type: "user", text: "d", at }, { type: "stopped", at }]);
  assert.equal(noticeOf(root, row()), null);
  const terminal = { ...row(), mode: "interactive", state: "needs-you", dispatch: null, notification: "Claude needs your permission to use Bash" };
  assert.deepEqual(noticeOf(root, terminal), { ...base, terminal: true, kind: "blocked", text: "Claude needs your permission to use Bash" });
});

test("turn commands match the documented argv", () => {
  const c = HARNESSES.claude;
  const flags = ["--permission-mode", "auto", "--output-format", "stream-json", "--verbose", "--input-format", "stream-json",
    "--replay-user-messages", "--permission-prompt-tool", "stdio", "--disallowedTools=EnterPlanMode,ExitPlanMode,SendToProject,SendToProjectContext"];
  assert.deepEqual(c.firstTurn("hi", null, "d1"), ["claude", "-p", "--session-id", "d1", ...flags]);
  assert.deepEqual(c.firstTurn("hi", "m", "d1"), ["claude", "-p", "--session-id", "d1", ...flags, "--model", "m"]);
  assert.deepEqual(c.nextTurn("s1", "more", null), ["claude", "-p", "--resume", "s1", ...flags]);
  assert.deepEqual(c.nextTurn("s1", "more", "m"), ["claude", "-p", "--resume", "s1", ...flags, "--model", "m"]);
  assert.deepEqual(JSON.parse(c.input!("two\nlines")), { type: "user", message: { role: "user", content: "two\nlines" } });
  const x = HARNESSES.codex;
  assert.deepEqual(x.firstTurn("hi", null, "d1"), ["codex", "exec", "--json", "--approve-for-me", "--", "hi"]);
  assert.deepEqual(x.firstTurn("hi", "m", "d1"), ["codex", "exec", "--json", "--approve-for-me", "-m", "m", "--", "hi"]);
  assert.deepEqual(x.nextTurn("s1", "more", null), ["codex", "exec", "--json", "--approve-for-me", "resume", "s1", "--", "more"]);
  assert.deepEqual(x.nextTurn("s1", "more", "m"), ["codex", "exec", "--json", "--approve-for-me", "-m", "m", "resume", "s1", "--", "more"]);
});

test("a message that starts with a dash comes after -- or on stdin, so no harness reads it as an option", () => {
  for (const h of Object.values(HARNESSES)) {
    if (h.input) {
      assert.ok(!h.nextTurn("s1", "--help me", "m").includes("--help me"));
      continue;
    }
    for (const argv of [h.firstTurn("- fix the tests", null, "d1"), h.nextTurn("s1", "--help me", "m")]) {
      const text = argv[argv.length - 1];
      assert.match(text, /^-/);
      assert.equal(argv[argv.length - 2], "--", `${h.name}: ${JSON.stringify(argv)}`);
      assert.equal(argv.indexOf("--"), argv.length - 2);
    }
  }
});

test("claude parser reads the recorded turn", () => {
  const r = parseAll("claude", "claude-turn.jsonl");
  assert.equal(r.sessionId, "baedc373-3de0-4990-83d3-bcd699566a7b");
  assert.deepEqual(r.items, [
    { type: "tool", name: "Bash", summary: "echo sample-ok" },
    { type: "agent", text: "The command ran and printed `sample-ok`." },
  ]);
  assert.deepEqual(r.tokens, { input: 4 + 44386, output: 95, cache_read: 67891 });
});

test("claude parser: a repeated message from stdin says that the agent has it", () => {
  const h = HARNESSES.claude;
  const line = JSON.parse(h.during!("also this", "u1"));
  assert.deepEqual(line, { type: "user", uuid: "u1", message: { role: "user", content: "also this" } });
  assert.deepEqual(h.parseLine(JSON.stringify({ ...line, isReplay: true })), { items: [], received: "u1" });
  assert.deepEqual(h.parseLine(JSON.stringify(line)), { items: [] }, "a tool result is a user event too");
  assert.equal(HARNESSES.codex.during, undefined);
  const back = JSON.parse(h.takeBack!("u1"));
  assert.deepEqual(back.request, { subtype: "cancel_async_message", message_uuid: "u1" });
  const answer = (response: object) => h.parseLine(JSON.stringify({ type: "control_response", response: { request_id: back.request_id, ...response } }));
  assert.deepEqual(answer({ subtype: "success", response: { cancelled: true } }), { items: [], takenBack: { id: "u1", ok: true } });
  assert.deepEqual(answer({ subtype: "success", response: { cancelled: false } }), { items: [], takenBack: { id: "u1", ok: false } });
  assert.deepEqual(answer({ subtype: "error", error: "unknown" }), { items: [], takenBack: { id: "u1", ok: false } });
});

test("a message during a turn starts no turn for the notes and the turn start", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-during-"));
  const id = "aaaaaaaa-0000-0000-0000-0000000000d1";
  createDispatch(root, { dispatch_id: id, agent: "claude", model: null, cwd: "/x", session_id: id, created_at: "2026-12-14T10:00:00Z" });
  appendItems(root, id, [
    { type: "user", text: "a", at: "2026-12-14T10:00:01Z" },
    { type: "user", text: "b", at: "2026-12-14T10:00:05Z", during: true },
    { type: "turn_end", at: "2026-12-14T10:00:09Z", ok: true, exit_code: 0, tokens: null },
  ]);
  const v = viewDispatch(root, id)!;
  assert.deepEqual([v.turn_at, v.turns], ["2026-12-14T10:00:01Z", 1]);
  const own = readItems(root, id);
  // The chat turn runs to its turn_end: the same message in the transcript is not a terminal turn.
  assert.equal(withTerminalTurns(own, [{ type: "user", text: "b", at: "2026-12-14T10:00:06Z" }]).length, own.length);
});

test("claude parser: a question goes on the page and ends the turn; other requests are denied", () => {
  const r = parseAll("claude", "claude-question.jsonl");
  const question = { question: "Which color do you want?", header: "Color", multi: false,
    choices: [{ label: "Red", description: "Pick red." }, { label: "Blue", description: "Pick blue.", preview: "#00f" }] };
  assert.deepEqual(r.items, [{ type: "question", questions: [question] }]);
  const lines = fixtureLines("claude-question.jsonl");
  const h = HARNESSES.claude;
  const reply = JSON.parse(h.parseLine(lines[2]).reply!);
  assert.equal(reply.response.request_id, "r1");
  assert.deepEqual(reply.response.response, { behavior: "deny", message: ASKED });
  assert.equal(h.parseLine(lines[3]).done, true);
  const ask = (request: object) => h.parseLine(JSON.stringify({ type: "control_request", request_id: "r2", request }));
  const bash = ask({ subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } });
  assert.deepEqual(bash.items, []);
  assert.match(bash.reply!, /"behavior":"deny"/);
  assert.deepEqual(ask({ subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: "x" } }).items, []);
  assert.match(ask({ subtype: "other" }).reply!, /"subtype":"error"/);
});

test("claude parser reports an error result and summarizes tools", () => {
  const h = HARNESSES.claude;
  assert.equal(h.parseLine(JSON.stringify({ type: "result", is_error: true, result: "Boom" })).error, "Boom");
  const tool = (input: unknown) => (h.parseLine(JSON.stringify({
    type: "assistant", message: { content: [{ type: "tool_use", name: "T", input }] },
  })).items[0] as { summary: string }).summary;
  assert.equal(tool({ file_path: "/a/b", pattern: "x" }), "/a/b");
  assert.equal(tool({ pattern: "x*" }), "x*");
  assert.equal(tool({ n: 1, other: "first" }), "first");
  assert.equal(tool({ n: 1 }), "");
  assert.equal(tool({ command: "a\nb" }), "a");
  assert.equal(tool({ command: "x".repeat(300) }).length, 120);
});

test("codex parser reads the recorded turns", () => {
  const r = parseAll("codex", "codex-turn.jsonl");
  assert.equal(r.sessionId, "01a2771f-5993-75b3-ace7-616e0f506fd2");
  assert.deepEqual(r.items, [
    { type: "agent", text: "I\u2019ll run the command." },
    { type: "tool", name: "Shell", summary: "echo sample-ok" },
    { type: "agent", text: "The command printed `sample-ok`." },
  ]);
  assert.deepEqual(r.tokens, { input: 34318 - 22329, output: 47, cache_read: 22329 });
  assert.equal(parseAll("codex", "codex-resume.jsonl").items.length, 3);
});

test("codex parser handles failures, started items, and other item types", () => {
  const h = HARNESSES.codex;
  assert.equal(h.parseLine(JSON.stringify({ type: "turn.failed", error: { message: "nope" } })).error, "nope");
  assert.equal(h.parseLine(JSON.stringify({ type: "error", message: "bad" })).error, "bad");
  assert.deepEqual(h.parseLine(JSON.stringify({ type: "item.started", item: { type: "command_execution", command: "ls" } })).items, []);
  assert.deepEqual(h.parseLine(JSON.stringify({
    type: "item.completed", item: { type: "file_change", changes: [{ path: "a.ts" }, { path: "b.ts" }] },
  })).items, [{ type: "tool", name: "Edit", summary: "a.ts, b.ts", paths: ["a.ts", "b.ts"], action: "edit" }]);
  assert.deepEqual(h.parseLine(JSON.stringify({ type: "item.completed", item: { type: "web_search" } })).items,
    [{ type: "tool", name: "web_search", summary: "" }]);
});

test("claude parser marks an authentication failure, and no other error", () => {
  const kind = (o: object) => HARNESSES.claude.parseLine(JSON.stringify(o)).errorKind;
  const result = { type: "result", is_error: true, result: "x" };
  assert.equal(kind({ ...result, api_error: "no_credential", api_error_status: null }), "auth");
  assert.equal(kind({ ...result, api_error_status: 401, api_error_type: "authentication_error" }), "auth");
  assert.equal(kind({ type: "assistant", error: "authentication_failed", message: { content: [] } }), "auth");
  assert.equal(kind({ ...result, api_error_status: 529, api_error_type: "overloaded_error" }), undefined);
  assert.equal(kind({ ...result, result: "The test for the 401 page: not logged in" }), undefined);
  assert.equal(kind({ type: "result", is_error: false, result: "ok" }), undefined);
});

test("codex tells an authentication failure from other errors", () => {
  const auth = (t: string) => HARNESSES.codex.isAuthError(t);
  assert.equal(auth("Reading additional input from stdin...\nError: Not logged in. Run `codex login` or set CODEX_API_KEY."), true);
  assert.equal(auth("unexpected status 401 Unauthorized: Incorrect API key provided: invalid."), true);
  assert.equal(auth("Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again."), true);
  assert.equal(auth("Your authentication session could not be refreshed automatically. Please log out and sign in again."), true);
  assert.equal(auth("unexpected status 429 Too Many Requests"), false);
  assert.equal(auth("boom"), false);
});

test("claude parser drops the reply that only says to run /login", () => {
  assert.deepEqual(parseAll("claude", "claude-signed-out.jsonl").items, []);
});

const loginOutput = (agent: string) => fs.readFileSync(path.join(ROOT, "tests", "fixtures", "login", `${agent}.txt`), "utf8");

test("the login output gives the link, and the one-time code of Codex", () => {
  assert.deepEqual(loginPrompt("claude", loginOutput("claude")), { url: "https://claude.ai/oauth/authorize?z-EXAMPLE", code: null });
  assert.deepEqual(loginPrompt("codex", loginOutput("codex")), { url: "https://auth.openai.com/codex/device", code: "ABCD-12345" });
  assert.deepEqual(loginPrompt("claude", "Opening browser"), { url: null, code: null });
  // The output arrives in pieces: a link or code that is not complete yet does not count.
  assert.deepEqual(loginPrompt("codex", "1. Open\n   https://auth.openai.com/co"), { url: null, code: null });
  assert.deepEqual(loginPrompt("codex", "   https://auth.openai.com/codex/device\n   ABCD-12"), { url: "https://auth.openai.com/codex/device", code: null });
});

test("a failed login gives its last line as the error", () => {
  assert.equal(loginError(loginOutput("claude") + "Couldn't log in: That code wasn't accepted.\n"), "Couldn't log in: That code wasn't accepted.");
  assert.equal(loginError(""), null);
});

test("a credential in the environment is named, and an empty one does not count", () => {
  assert.equal(credentialVar("claude", { CLAUDE_CODE_OAUTH_TOKEN: "x" }), "CLAUDE_CODE_OAUTH_TOKEN");
  assert.equal(credentialVar("codex", { CODEX_API_KEY: "x" }), "CODEX_API_KEY");
  assert.equal(credentialVar("codex", { CLAUDE_CODE_OAUTH_TOKEN: "x", CODEX_API_KEY: "" }), null);
});

test("claude parser records paths and action on file tools", () => {
  assert.deepEqual(parseAll("claude", "claude-tools.jsonl").items, [
    { type: "tool", name: "Read", summary: "/w/a.ts", paths: ["/w/a.ts"], action: "read" },
    { type: "tool", name: "Write", summary: "/w/b.ts", paths: ["/w/b.ts"], action: "edit" },
    { type: "tool", name: "NotebookEdit", summary: "/w/n.ipynb", paths: ["/w/n.ipynb"], action: "edit" },
    { type: "tool", name: "Bash", summary: "ls" },
  ]);
});

test("codex parser records paths and action on a file change", () => {
  assert.deepEqual(parseAll("codex", "codex-file-change.jsonl").items, [
    { type: "tool", name: "Edit", summary: "/w/a.ts, /w/b.ts", paths: ["/w/a.ts", "/w/b.ts"], action: "edit" },
  ]);
});

const CHAT_TAIL = "When this session starts work on a goal, attach it with `acc session attach <goal>`."
  + " A session has one goal: attaching a goal detaches the current one. Detach a finished one with `acc session detach <goal>`. For new work, create the goal with `goal-new <goal>`,"
  + " and its worktree with `wt-new <repo> <goal>` when you start to edit code, then attach the goal.\n";
const SECRETS = "Answers to your questions are stored on disk: never ask for a password, a token, or another secret.";
const ASK_HELP = "To ask the user a question with choices, run `acc ask \"<question>\" --choice \"<label>: <description>\" --choice ...` and end your turn. ";

test("chatPrompt with no goals", () => {
  assert.equal(chatPrompt({ project: "demo", projectDir: "projects/demo", goals: [], agent: "claude" }), [
    "You work in the control-center project demo, in projects/demo.",
    "No goal is attached yet.",
    CHAT_TAIL + SECRETS,
  ].join("\n"));
});

test("chatPrompt with a goal", () => {
  assert.equal(chatPrompt({
    project: "demo", projectDir: "projects/demo",
    goals: [{ goal: "demo/a", goalFile: "projects/demo/goals/a.md" }], agent: "codex",
  }), [
    "You work in the control-center project demo, in projects/demo.",
    "Goal:",
    "- demo/a: read projects/demo/goals/a.md first.",
    CHAT_TAIL + ASK_HELP + SECRETS,
  ].join("\n"));
});

test("parsers ignore lines that are not JSON", () => {
  for (const h of Object.values(HARNESSES)) assert.deepEqual(h.parseLine("not json"), { items: [] });
});

// ---------------------------------------------------------------------------
// dispatch folder store

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

function metaFor(id: string, created_at = "2026-12-14T10:00:00+00:00"): DispatchMeta {
  return { dispatch_id: id, agent: "claude", model: null, goal: "p/t", cwd: "/x", session_id: null, created_at };
}

function withStore(fn: (root: string) => void) {
  const tmp = path.join(ROOT, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "dispatch-"));
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function deadPid(): number {
  const r = spawnSync("true");
  return r.pid;
}

test("dispatchDir rejects ids that are not 36 hex or dash characters", () => {
  withStore((root) => {
    assert.throws(() => dispatchDir(root, "../x"));
    assert.throws(() => dispatchDir(root, "short"));
    assert.equal(dispatchDir(root, ID_A), path.join(root, ".state", "dispatch", ID_A));
  });
});

test("dispatch meta can be created, read, and replaced", () => {
  withStore((root) => {
    assert.equal(readMeta(root, ID_A), null);
    createDispatch(root, metaFor(ID_A));
    assert.deepEqual(readMeta(root, ID_A), metaFor(ID_A));
    writeMeta(root, { ...metaFor(ID_A), session_id: "s1" });
    assert.equal(readMeta(root, ID_A)?.session_id, "s1");
    assert.deepEqual(fs.readdirSync(dispatchDir(root, ID_A)).filter((n) => n.includes("tmp")), []);
  });
});

test("dispatch items are read in order and a corrupt line is skipped", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    assert.deepEqual(readItems(root, ID_B), []);
    appendItems(root, ID_A, [{ type: "user", text: "a", at: "t1" }]);
    fs.appendFileSync(path.join(dispatchDir(root, ID_A), "turns.jsonl"), "{not json\n");
    appendItems(root, ID_A, [{ type: "agent", text: "b", at: "t2" }, { type: "stopped", at: "t3" }]);
    assert.deepEqual(readItems(root, ID_A).map((i) => i.type), ["user", "agent", "stopped"]);
  });
});

test("an item appended after a torn last line starts on its own line", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    appendItems(root, ID_A, [{ type: "user", text: "a", at: "t1" }]);
    fs.appendFileSync(path.join(dispatchDir(root, ID_A), "turns.jsonl"), '{"type":"agent","te');
    appendItems(root, ID_A, [{ type: "turn_end", at: "t2", ok: false, exit_code: null, tokens: null, error: "x" }]);
    assert.deepEqual(readItems(root, ID_A).map((i) => i.type), ["user", "turn_end"]);
  });
});

test("processStart gives a start time for a live pid and null for a dead one", () => {
  assert.match(processStart(process.pid) ?? "", /\d{4}/);
  assert.equal(processStart(process.pid), processStart(process.pid)?.trim());
  assert.equal(processStart(deadPid()), null);
});

test("takeLock lets one caller win, and writeLock and releaseLock edit the lock", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    assert.equal(lockState(root, ID_A), "free");
    assert.equal(takeLock(root, ID_A, process.pid), true);
    assert.equal(takeLock(root, ID_A, process.pid), false);
    assert.equal(lockState(root, ID_A), "running");
    assert.equal(readLock(root, ID_A)?.pid, process.pid);
    writeLock(root, ID_A, process.pid);
    assert.equal(readLock(root, ID_A)?.started, processStart(process.pid));
    releaseLock(root, ID_A, 1);
    assert.equal(lockState(root, ID_A), "running");
    releaseLock(root, ID_A, process.pid);
    assert.equal(lockState(root, ID_A), "free");
    assert.equal(readLock(root, ID_A), null);
  });
});

test("a lock that names a dead pid is stale and takeLock replaces it", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    fs.writeFileSync(path.join(dispatchDir(root, ID_A), "turn.lock"),
      JSON.stringify({ pid: deadPid(), started: "old", at: "t" }));
    assert.equal(lockState(root, ID_A), "stale");
    assert.equal(takeLock(root, ID_A, process.pid), true);
    assert.equal(lockState(root, ID_A), "running");
  });
});

test("a lock with a live pid but another start time is stale", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    fs.writeFileSync(path.join(dispatchDir(root, ID_A), "turn.lock"),
      JSON.stringify({ pid: process.pid, started: "not the start time", at: "t" }));
    assert.equal(lockState(root, ID_A), "stale");
  });
});

// Put a stub `ps` first on PATH. It fails the first `fails` calls (all
// calls when fails is null), then runs the real ps.
function withStubPs(root: string, fails: number | null, fn: () => void) {
  const bin = path.join(root, "stub-bin");
  fs.mkdirSync(bin, { recursive: true });
  const count = path.join(bin, "count");
  fs.writeFileSync(path.join(bin, "ps"), [
    "#!/bin/sh",
    `n=$(cat "${count}" 2>/dev/null || echo 0); echo $((n + 1)) >"${count}"`,
    fails === null ? "exit 1" : `[ "$n" -lt ${fails} ] && exit 1`,
    'exec /bin/ps "$@"',
  ].join("\n") + "\n", { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${old}`;
  try {
    fn();
  } finally {
    process.env.PATH = old;
  }
}

test("a lock whose live pid ps cannot see stays running", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    const lockFile = path.join(dispatchDir(root, ID_A), "turn.lock");
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, started: processStart(process.pid), at: "t" }));
    withStubPs(root, null, () => {
      assert.equal(lockState(root, ID_A), "running");
      assert.equal(closeStale(root, ID_A), false);
      assert.equal(takeLock(root, ID_A, process.pid), false);
      // pid 1 belongs to another user: kill(1, 0) fails with EPERM, and the process lives.
      fs.writeFileSync(lockFile, JSON.stringify({ pid: 1, started: "x", at: "t" }));
      assert.equal(lockState(root, ID_A), "running");
      fs.writeFileSync(lockFile, JSON.stringify({ pid: deadPid(), started: "x", at: "t" }));
      assert.equal(lockState(root, ID_A), "stale");
    });
    assert.equal(readItems(root, ID_A).length, 0);
  });
});

test("takeLock retries ps once and never writes a lock without a start time", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    withStubPs(root, 1, () => {
      assert.equal(takeLock(root, ID_A, process.pid), true);
    });
    assert.equal(readLock(root, ID_A)?.started, processStart(process.pid));
    releaseLock(root, ID_A, process.pid);
    fs.rmSync(path.join(root, "stub-bin"), { recursive: true });
    withStubPs(root, null, () => {
      assert.throws(() => takeLock(root, ID_A, process.pid), /start time/);
      assert.equal(readLock(root, ID_A), null);
      assert.equal(lockState(root, ID_A), "free");
    });
  });
});

test("closeStale ends a stale turn once and the view shows it as failed", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    appendItems(root, ID_A, [
      { type: "turn_end", at: "t1", ok: true, exit_code: 0, tokens: { input: 1, output: 2, cache_read: 3 } },
    ]);
    assert.equal(closeStale(root, ID_A), false);
    fs.writeFileSync(path.join(dispatchDir(root, ID_A), "turn.lock"),
      JSON.stringify({ pid: deadPid(), started: "old", at: "t" }));
    let v = viewDispatch(root, ID_A);
    assert.equal(v?.stale, true);
    assert.equal(v?.failed, true);
    assert.equal(v?.running, false);
    assert.equal(closeStale(root, ID_A), true);
    const ends = readItems(root, ID_A).filter((i) => i.type === "turn_end");
    assert.equal(ends.length, 2);
    const last = ends[1];
    assert.equal(last.type === "turn_end" && last.ok, false);
    assert.equal(last.type === "turn_end" && last.error, "The turn stopped without finishing");
    assert.equal(lockState(root, ID_A), "free");
    assert.equal(closeStale(root, ID_A), false);
    v = viewDispatch(root, ID_A);
    assert.equal(v?.failed, true);
    assert.equal(v?.stale, false);
    assert.equal(readItems(root, ID_A).filter((i) => i.type === "turn_end").length, 2);
  });
});

test("viewDispatch sums tokens over turns and reports running", () => {
  withStore((root) => {
    assert.equal(viewDispatch(root, ID_A), null);
    createDispatch(root, metaFor(ID_A));
    appendItems(root, ID_A, [
      { type: "turn_end", at: "t1", ok: true, exit_code: 0, tokens: { input: 1, output: 2, cache_read: 3 } },
      { type: "turn_end", at: "t2", ok: true, exit_code: 0, tokens: { input: 10, output: 20, cache_read: 30 } },
      { type: "turn_end", at: "t3", ok: true, exit_code: 0, tokens: null },
    ]);
    let v = viewDispatch(root, ID_A);
    assert.deepEqual(v?.tokens, { input: 11, output: 22, cache_read: 33 });
    assert.equal(v?.failed, false);
    assert.equal(v?.running, false);
    takeLock(root, ID_A, process.pid);
    v = viewDispatch(root, ID_A);
    assert.equal(v?.running, true);
    assert.equal(v?.failed, false);
  });
});

test("listDispatches sorts by last activity and skips folders without meta", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    createDispatch(root, { ...metaFor(ID_B), created_at: "2026-12-14T11:00:00+00:00" });
    fs.mkdirSync(dispatchDir(root, "33333333-3333-4333-8333-333333333333"), { recursive: true });
    appendItems(root, ID_A, [{ type: "user", text: "a", at: "t" }]);
    const old = new Date("2026-01-01T00:00:00Z");
    fs.utimesSync(path.join(dispatchDir(root, ID_B), "meta.json"), old, old);
    const ids = listDispatches(root).map((d) => d.id);
    assert.deepEqual(ids, [ID_A, ID_B]);
  });
});

test("pruneDispatches removes old folders and keeps fresh ones", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A, "2025-01-01T00:00:00+00:00"));
    createDispatch(root, metaFor(ID_B));
    appendItems(root, ID_A, [{ type: "user", text: "a", at: "t" }]);
    const old = new Date(Date.now() - 31 * DAY * 1000);
    for (const n of fs.readdirSync(dispatchDir(root, ID_A))) fs.utimesSync(path.join(dispatchDir(root, ID_A), n), old, old);
    pruneDispatches(root, 30);
    assert.equal(fs.existsSync(dispatchDir(root, ID_A)), false);
    assert.equal(fs.existsSync(dispatchDir(root, ID_B)), true);
  });
});

// Run `fn` in two node processes at the same moment against one dispatch folder.
// Each prints its result as JSON, then stays alive briefly so a lock naming it stays live.
async function raceTwo(root: string, call: string): Promise<unknown[]> {
  const script = path.join(root, "race.ts");
  fs.writeFileSync(script, [
    `import { takeLock, closeStale } from ${JSON.stringify(path.join(ROOT, "dashboard/server/dispatch.ts"))};`,
    `const [root, id, at] = process.argv.slice(2);`,
    `while (Date.now() < Number(at)) {}`,
    `const r = ${call};`,
    `console.log(JSON.stringify(r));`,
    `setTimeout(() => {}, 700);`,
  ].join("\n"));
  const at = String(Date.now() + 600);
  const run = () => new Promise<unknown>((resolve, reject) => {
    const c = spawn("node", [script, root, ID_A, at], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("error", reject);
    c.on("close", () => resolve(JSON.parse(out)));
  });
  return Promise.all([run(), run()]);
}

test("two processes racing for a stale lock: exactly one takeLock wins", async () => {
  const tmp = path.join(ROOT, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "dispatch-"));
  try {
    createDispatch(root, metaFor(ID_A));
    fs.writeFileSync(path.join(dispatchDir(root, ID_A), "turn.lock"),
      JSON.stringify({ pid: deadPid(), started: "old", at: "t" }));
    const results = await raceTwo(root, "takeLock(root, id, process.pid)");
    assert.deepEqual([...results].sort(), [false, true]);
    assert.equal(fs.existsSync(path.join(dispatchDir(root, ID_A), "turn.guard")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("two processes racing to close a stale turn: exactly one turn_end", async () => {
  const tmp = path.join(ROOT, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "dispatch-"));
  try {
    createDispatch(root, metaFor(ID_A));
    fs.writeFileSync(path.join(dispatchDir(root, ID_A), "turn.lock"),
      JSON.stringify({ pid: deadPid(), started: "old", at: "t" }));
    const results = await raceTwo(root, "closeStale(root, id)");
    assert.deepEqual([...results].sort(), [false, true]);
    assert.equal(readItems(root, ID_A).filter((i) => i.type === "turn_end").length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("closeStale leaves a live lock alone, and an old guard from a dead holder is broken", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    takeLock(root, ID_A, process.pid);
    assert.equal(closeStale(root, ID_A), false);
    assert.equal(lockState(root, ID_A), "running");
    releaseLock(root, ID_A, process.pid);
    const g = path.join(dispatchDir(root, ID_A), "turn.guard");
    fs.writeFileSync(g, "");
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(g, old, old);
    assert.equal(takeLock(root, ID_A, process.pid), true);
  });
});

test("goalDispatches views only the dispatches of the goal, newest activity first", () => {
  withStore((root) => {
    const ID_D = "44444444-4444-4444-8444-444444444444";
    createDispatch(root, metaFor(ID_A));
    createDispatch(root, metaFor(ID_B));
    createDispatch(root, { ...metaFor(ID_D), goal: "p/other" });
    appendItems(root, ID_B, [{ type: "user", text: "m", at: "2026-12-15T10:00:00+00:00" }]);
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(path.join(dispatchDir(root, ID_A), "meta.json"), old, old);
    appendItems(root, ID_D, [{ type: "user", text: "m", at: "2026-12-15T10:00:00+00:00" }]);
    const want = listDispatches(root).filter((v) => v.meta.goal === "p/t").map((v) => v.id);
    const reads: string[] = [];
    const orig = fs.readFileSync;
    (fs as any).readFileSync = (f: any, ...rest: any[]) => {
      reads.push(String(f));
      return (orig as any)(f, ...rest);
    };
    let got: DispatchView[];
    try {
      got = goalDispatches(root, "p/t");
    } finally {
      (fs as any).readFileSync = orig;
    }
    assert.deepEqual(got.map((v) => v.id), want);
    assert.equal(want.length, 2);
    assert.equal(reads.some((f) => f.includes(ID_D) && !f.endsWith("meta.json")), false);
    assert.deepEqual(goalDispatches(root, "p/none"), []);
  });
});

test("setIsolated keeps isolation in its own file, and meta.json is not written", () => {
  withStore((root) => {
    createDispatch(root, metaFor(ID_A));
    const metaFile = path.join(dispatchDir(root, ID_A), "meta.json");
    const before = fs.readFileSync(metaFile, "utf8");
    setIsolated(root, ID_A, true);
    assert.equal(fs.existsSync(path.join(dispatchDir(root, ID_A), "isolated")), true);
    assert.equal(fs.readFileSync(metaFile, "utf8"), before);
    assert.equal(viewDispatch(root, ID_A)?.meta.isolated, true);
    assert.equal(goalDispatches(root, "p/t")[0].meta.isolated, true);
    setIsolated(root, ID_A, false);
    assert.equal(fs.existsSync(path.join(dispatchDir(root, ID_A), "isolated")), false);
    assert.equal(viewDispatch(root, ID_A)?.meta.isolated, false);
  });
});

test("an old meta.json with isolated true counts as on, and setIsolated off clears it", () => {
  withStore((root) => {
    createDispatch(root, { ...metaFor(ID_A), isolated: true });
    assert.equal(viewDispatch(root, ID_A)?.meta.isolated, true);
    setIsolated(root, ID_A, false);
    assert.equal(viewDispatch(root, ID_A)?.meta.isolated, false);
    assert.equal("isolated" in (readMeta(root, ID_A) ?? {}), false);
  });
});

// notes about other sessions

const NOTE_HEAD = "Other agents in this session:";
const NOTE_TAIL = "Read a log when you need the detail. Before you edit files that a running session may also edit,"
  + " wait for it with `acc dispatch --wait-idle <dispatch_id>`, or propose your changes in a stacked worktree"
  + " (`wt-new`).";

function viewFor(id: string, agent: string, last_at: string, extra: Partial<DispatchView> = {},
  meta: Partial<DispatchMeta> = {}): DispatchView {
  return {
    id, meta: { ...metaFor(id), agent, ...meta }, running: false, failed: false, stale: false, last_at,
    tokens: { input: 0, output: 0, cache_read: 0 }, turns: 0, last_end_at: null, turn_at: null, ...extra,
  };
}

const userAt = (at: string): ChatItem => ({ type: "user", text: "m", at });
const ID_C = "33333333-3333-4333-8333-333333333333";
const logOf = (id: string) => `/c/.state/dispatch/${id}/turns.jsonl`;

function noteFor(items: Record<string, ChatItem[]>, self: DispatchView, others: DispatchView[],
  attachments: (ChatEvent & { goalFile?: string })[] = []): string | null {
  return sessionNote(self, others, (id) => items[id] ?? [], logOf, attachments);
}

test("sessionNote: no other session gives no note", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00");
  assert.equal(noteFor({ [ID_A]: [userAt("2026-12-15T10:00:00+00:00")] }, self, []), null);
});

test("sessionNote counts the other session's turns after this session's last message", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00");
  const other = viewFor(ID_B, "codex", "2026-12-15T10:05:00+00:00");
  const items = {
    [ID_A]: [userAt("2026-12-15T10:00:00+00:00"), userAt("2026-12-15T10:02:00+00:00")],
    [ID_B]: [userAt("2026-12-15T10:01:00+00:00"), userAt("2026-12-15T10:03:00+00:00"), userAt("2026-12-15T10:04:00+00:00")],
  };
  assert.equal(noteFor(items, self, [other]), [
    NOTE_HEAD,
    `- Codex ${ID_B}: 2 new turns since your last message. Log: ${logOf(ID_B)}`,
    NOTE_TAIL,
  ].join("\n"));
  items[ID_B].pop();
  assert.equal(noteFor(items, self, [other])?.split("\n")[1],
    `- Codex ${ID_B}: 1 new turn since your last message. Log: ${logOf(ID_B)}`);
});

test("sessionNote: an other session with no new turns qualifies only while it runs a turn", () => {
  const self = viewFor(ID_A, "codex", "2026-12-15T10:00:00+00:00");
  const items = { [ID_A]: [userAt("2026-12-15T10:02:00+00:00")], [ID_B]: [userAt("2026-12-15T10:01:00+00:00")] };
  assert.equal(noteFor(items, self, [viewFor(ID_B, "claude", "2026-12-15T10:01:00+00:00")]), null);
  const running = viewFor(ID_B, "claude", "2026-12-15T10:01:00+00:00", { running: true });
  assert.equal(noteFor(items, self, [running])?.split("\n")[1],
    `- Claude ${ID_B}: running a turn now. Log: ${logOf(ID_B)}`);
  items[ID_B].push(userAt("2026-12-15T10:03:00+00:00"));
  assert.equal(noteFor(items, self, [running])?.split("\n")[1],
    `- Claude ${ID_B}: 1 new turn since your last message, running a turn now. Log: ${logOf(ID_B)}`);
});

test("sessionNote: for this session's first turn, every turn of the other session counts", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00");
  const many = Array.from({ length: 7 }, (_, i) => userAt(`2026-12-14T10:0${i}:00+00:00`));
  const note = noteFor({ [ID_B]: many }, self, [viewFor(ID_B, "codex", "2026-12-14T10:07:00+00:00")]);
  assert.equal(note?.split("\n").length, 3);
  assert.equal(note?.split("\n")[1], `- Codex ${ID_B}: 7 new turns since your last message. Log: ${logOf(ID_B)}`);
});

test("followNote names the followed session and each log of its agents", () => {
  const views = [viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00"), viewFor(ID_B, "codex", "2026-12-15T10:00:00+00:00")];
  assert.equal(followNote("Fix login", views, (v) => (v.id === ID_A ? ["/t/a.jsonl", logOf(ID_A)] : [logOf(ID_B)])), [
    'This session follows up on the session "Fix login":',
    `- Claude ${ID_A}. Log: /t/a.jsonl`,
    `- Claude ${ID_A}. Log: ${logOf(ID_A)}`,
    `- Codex ${ID_B}. Log: ${logOf(ID_B)}`,
    "Read a log when you need the detail.",
  ].join("\n"));
  assert.equal(followNote("Fix login", views, () => []), null);
});

test("sessionNote lists two other sessions, newest activity first", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T09:00:00+00:00");
  const items = { [ID_B]: [userAt("2026-12-15T10:00:00+00:00")], [ID_C]: [userAt("2026-12-15T10:00:00+00:00")] };
  const older = viewFor(ID_B, "codex", "2026-12-15T10:01:00+00:00");
  const newer = viewFor(ID_C, "claude", "2026-12-15T10:09:00+00:00");
  const lines = noteFor(items, self, [older, newer])?.split("\n");
  assert.deepEqual(lines?.slice(1, 3), [
    `- Claude ${ID_C}: 1 new turn since your last message. Log: ${logOf(ID_C)}`,
    `- Codex ${ID_B}: 1 new turn since your last message. Log: ${logOf(ID_B)}`,
  ]);
  assert.equal(lines?.[0], NOTE_HEAD);
  assert.equal(lines?.[3], NOTE_TAIL);
});

test("sessionNote: an isolated session gets no note, even while another runs a turn", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T09:00:00+00:00", {}, { isolated: true });
  const running = viewFor(ID_B, "codex", "2026-12-15T10:00:00+00:00", { running: true });
  assert.equal(noteFor({ [ID_B]: [userAt("2026-12-15T10:00:00+00:00")] }, self, [running]), null);
});

test("sessionNote: a turn in the same second as this session's last message counts as new", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00");
  const items = { [ID_A]: [userAt("2026-12-15T10:00:00+00:00")], [ID_B]: [userAt("2026-12-15T10:00:00+00:00")] };
  assert.match(noteFor(items, self, [viewFor(ID_B, "codex", "2026-12-15T10:00:00+00:00")]) ?? "", /1 new turn since/);
});

test("sessionNote: an other session whose turn ended after this session's last message qualifies", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T10:02:00+00:00");
  const items: Record<string, ChatItem[]> = {
    [ID_A]: [userAt("2026-12-15T10:02:00+00:00")],
    [ID_B]: [userAt("2026-12-15T10:01:00+00:00"),
      { type: "turn_end", at: "2026-12-15T10:03:00+00:00", ok: true, exit_code: 0, tokens: null }],
  };
  const other = viewFor(ID_B, "codex", "2026-12-15T10:03:00+00:00");
  assert.equal(noteFor(items, self, [other])?.split("\n")[1],
    `- Codex ${ID_B}: 1 turn ended since your last message. Log: ${logOf(ID_B)}`);
  // a stopped turn counts as ended; a turn that ended before this session's last message does not
  items[ID_B] = [
    userAt("2026-12-15T10:00:00+00:00"),
    { type: "turn_end", at: "2026-12-15T10:01:00+00:00", ok: true, exit_code: 0, tokens: null },
    userAt("2026-12-15T10:01:30+00:00"),
    { type: "turn_end", at: "2026-12-15T10:03:00+00:00", ok: false, exit_code: 1, tokens: null },
    { type: "stopped", at: "2026-12-15T10:04:00+00:00" },
  ];
  assert.equal(noteFor(items, self, [other])?.split("\n")[1],
    `- Codex ${ID_B}: 2 turns ended since your last message. Log: ${logOf(ID_B)}`);
});

test("sessionNote: new turns imply the ended turns, and the parts keep their order", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00");
  const end = (at: string): ChatItem => ({ type: "turn_end", at, ok: true, exit_code: 0, tokens: null });
  const items = {
    [ID_A]: [userAt("2026-12-15T10:00:00+00:00")],
    [ID_B]: [userAt("2026-12-15T10:01:00+00:00"), end("2026-12-15T10:02:00+00:00"), userAt("2026-12-15T10:03:00+00:00")],
  };
  const running = viewFor(ID_B, "codex", "2026-12-15T10:03:00+00:00", { running: true });
  assert.equal(noteFor(items, self, [running])?.split("\n")[1],
    `- Codex ${ID_B}: 2 new turns since your last message, running a turn now. Log: ${logOf(ID_B)}`);
});

test("sessionNote lists attach and detach events", () => {
  const self = viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00");
  const ev = (type: "attach" | "detach", goal: string, by: string, goalFile?: string) =>
    ({ type, goal, by, at: "2026-12-15T10:01:00+00:00", ...(goalFile ? { goalFile } : {}) });
  const events = [
    ev("attach", "demo/a", "user", "projects/demo/goals/a.md"),
    ev("detach", "demo/b", "codex"),
    ev("attach", "demo/c", "claude", "projects/demo/goals/c.md"),
  ];
  assert.equal(noteFor({}, self, [], events), [
    "Goal changes since your last message:",
    "- You attached demo/a. Goal file: projects/demo/goals/a.md",
    "- Codex detached demo/b.",
    "- Claude attached demo/c. Goal file: projects/demo/goals/c.md",
    NOTE_TAIL,
  ].join("\n"));
  const other = viewFor(ID_B, "codex", "2026-12-15T10:05:00+00:00", { running: true });
  const lines = noteFor({ [ID_B]: [] }, self, [other], events.slice(1, 2))?.split("\n");
  assert.deepEqual(lines, [
    NOTE_HEAD,
    `- Codex ${ID_B}: running a turn now. Log: ${logOf(ID_B)}`,
    "Goal changes since your last message:",
    "- Codex detached demo/b.",
    NOTE_TAIL,
  ]);
  const isolated = viewFor(ID_A, "claude", "2026-12-15T10:00:00+00:00", {}, { isolated: true });
  assert.equal(noteFor({}, isolated, [], events), null);
});

test("createChat then readChat round-trips", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-chat-"));
  const m = createChat(root, "demo", "First chat");
  assert.match(m.chat_id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(readChat(root, m.chat_id), m);
  assert.equal(m.project, "demo");
  assert.equal(m.title, "First chat");
  assert.deepEqual(m.events, []);
  assert.deepEqual(listChats(root).map((c) => c.chat_id), [m.chat_id]);
  assert.equal(readChat(root, "00000000-0000-0000-0000-000000000000"), null);
});

test("attachedGoals replays attach, detach, re-attach in order", () => {
  const ev = (type: "attach" | "detach", goal: string, at: string) => ({ type, goal, by: "user", at });
  const m = {
    chat_id: "x", project: "demo", title: "t", created_at: "2026-01-01T00:00:00Z",
    events: [
      ev("attach", "demo/a", "1"), ev("attach", "demo/b", "2"), ev("detach", "demo/a", "3"), ev("attach", "demo/a", "4"),
    ],
  };
  assert.deepEqual(attachedGoals(m).map((t) => [t.goal, t.at]), [["demo/b", "2"], ["demo/a", "4"]]);
});

test("updateChat from two processes keeps both changes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-chat-"));
  const m = createChat(root, "demo", "t");
  const mod = path.join(ROOT, "dashboard", "server", "chat.ts");
  const code = `import(${JSON.stringify(mod)}).then(({ updateChat }) => { for (let i = 0; i < 20; i++) ` +
    `updateChat(${JSON.stringify(root)}, ${JSON.stringify(m.chat_id)}, (c) => { c.events.push({ type: "attach", goal: "demo/t" + i, by: "user", at: "x" }); }); });`;
  const run = () => new Promise<number | null>((res) => spawn("node", ["-e", code], { stdio: "inherit" }).on("close", res));
  assert.deepEqual(await Promise.all([run(), run()]), [0, 0]);
  assert.equal(readChat(root, m.chat_id)!.events.length, 40);
});

test("migrateDispatches makes one chat per goal and is idempotent", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-chat-"));
  const ids = [
    ["11111111-1111-1111-1111-111111111111", "demo/a", "2026-01-02T00:00:00Z"],
    ["22222222-2222-2222-2222-222222222222", "demo/a", "2026-01-01T00:00:00Z"],
    ["33333333-3333-3333-3333-333333333333", "demo/b", "2026-01-03T00:00:00Z"],
  ];
  for (const [id, goal, at] of ids) {
    createDispatch(root, { dispatch_id: id, agent: "claude", model: null, goal, cwd: root, session_id: null, created_at: at });
  }
  assert.equal(migrateDispatches(root), 2);
  assert.equal(migrateDispatches(root), 0);
  const a1 = readMeta(root, ids[0][0])!.chat_id;
  assert.ok(a1);
  assert.equal(readMeta(root, ids[1][0])!.chat_id, a1);
  assert.notEqual(readMeta(root, ids[2][0])!.chat_id, a1);
  const chat = readChat(root, a1!)!;
  assert.equal(chat.project, "demo");
  assert.equal(chat.title, "a");
  assert.equal(chat.created_at, "2026-01-01T00:00:00Z");
  assert.deepEqual(chat.events, [{ type: "attach", goal: "demo/a", by: "user", at: "2026-01-01T00:00:00Z" }]);
  assert.equal(listChats(root).length, 2);
});

test("chatDir rejects a bad id", () => {
  assert.throws(() => chatDir("/x", "../x"), /bad session id/);
});

test("migrateDispatches from two processes makes one chat per goal", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-chat-"));
  const rows = [
    ["11111111-1111-1111-1111-111111111111", "demo/a"], ["22222222-2222-2222-2222-222222222222", "demo/a"],
    ["33333333-3333-3333-3333-333333333333", "demo/b"],
  ];
  for (const [id, goal] of rows) {
    createDispatch(root, { dispatch_id: id, agent: "claude", model: null, goal, cwd: root, session_id: null, created_at: "2026-01-01T00:00:00Z" });
  }
  const mod = path.join(ROOT, "dashboard", "server", "chat.ts");
  // Each child imports the module, signals ready, and waits for the go file, so both call
  // migrateDispatches at the same moment.
  const go = path.join(root, "go");
  const code = (n: number) => `import(${JSON.stringify(mod)}).then(({ migrateDispatches }) => {
    require("node:fs").writeFileSync(${JSON.stringify(path.join(root, `ready${n}`))}, "");
    const until = Date.now() + 10000;
    while (!require("node:fs").existsSync(${JSON.stringify(go)})) {
      if (Date.now() > until) process.exit(3);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
    }
    process.stdout.write(String(migrateDispatches(${JSON.stringify(root)})));
  });`;
  let exited = false;
  const run = (n: number) => new Promise<{ code: number | null; out: string }>((res) => {
    const c = spawn("node", ["-e", code(n)], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("close", (exitCode) => {
      exited = true;
      res({ code: exitCode, out });
    });
  });
  const both = Promise.all([run(1), run(2)]);
  // Fail, instead of hanging, when a child exits before it is ready or never gets ready.
  const deadline = Date.now() + 10000;
  while (!fs.existsSync(path.join(root, "ready1")) || !fs.existsSync(path.join(root, "ready2"))) {
    if (exited) assert.fail("a child exited before it was ready");
    if (Date.now() > deadline) assert.fail("the children were not ready after 10 seconds");
    await new Promise((r) => setTimeout(r, 5));
  }
  fs.writeFileSync(go, "");
  const results = await both;
  assert.deepEqual(results.map((r) => r.code), [0, 0]);
  // Exactly one process created the two chats.
  assert.equal(results.reduce((n, r) => n + Number(r.out), 0), 2);
  assert.equal(listChats(root).length, 2);
  assert.equal(readMeta(root, rows[0][0])!.chat_id, readMeta(root, rows[1][0])!.chat_id);
});

test("the scan names each kind of old data: from before the rename to goals, and the worktree: key", () => {
  withStore((root) => {
    const center = new Center(root);
    const pr = { slug: "p", dir: path.join(root, "projects", "p") };
    assert.deepEqual(center.oldDataErrors([pr]), []);
    fs.mkdirSync(path.join(pr.dir, "handoffs"), { recursive: true });
    const chat = createChat(root, "p", "Old");
    updateChat(root, chat.chat_id, (m) => {
      m.events.push({ type: "attach", task: "p/t", by: "user", at: "2026-12-15T09:00:00Z" } as unknown as ChatEvent);
    });
    createDispatch(root, { ...metaFor(ID_A), task: "p/t" } as unknown as DispatchMeta);
    const sdir = path.join(root, ".state", "harness-sessions");
    fs.mkdirSync(sdir, { recursive: true });
    for (const n of ["a", "b"]) fs.writeFileSync(path.join(sdir, `${n}.json`), JSON.stringify({ version: 1, task: "p/t" }));
    fs.writeFileSync(path.join(sdir, "c.json"), JSON.stringify({ version: 1, goal: "p/t" }));
    fs.writeFileSync(path.join(sdir, "torn.json"), "{");
    const gdir = path.join(pr.dir, "goals");
    fs.mkdirSync(gdir, { recursive: true });
    for (const n of ["a", "b"]) fs.writeFileSync(path.join(gdir, `${n}.md`), "---\nstatus: active\nworktree: code/r/x\n---\n");
    fs.writeFileSync(path.join(gdir, "c.md"), "---\nstatus: active\nworktrees:\n  - code/r/x\n---\nworktree: in the body\n");
    const fix = "from before the rename to goals; run bin/migrate-goals";
    assert.deepEqual(center.oldDataErrors([pr]), [
      `projects/p/handoffs/: a folder ${fix}`,
      "projects/p/goals/: 2 goal files use the old key worktree:, from before a goal had a list of worktrees; run bin/migrate-goals",
      `.state/harness-sessions/: 2 records ${fix}`,
      `.state/dispatch/: 1 record ${fix}`,
      `.state/sessions/: 1 record ${fix}`,
    ]);
  });
});

test("a scan of a sandbox lists a chat with its agents, goals, and state", () => {
  withStore((root) => {
    const chat = createChat(root, "p", "Two agents");
    updateChat(root, chat.chat_id, (m) => {
      m.events.push({ type: "attach", goal: "p/t", by: "user", at: "2026-12-15T09:00:00Z" });
    });
    const archived = createChat(root, "p", "Empty");
    updateChat(root, archived.chat_id, (m) => { m.archived_at = m.created_at; });
    createDispatch(root, { ...metaFor(ID_A), chat_id: chat.chat_id, agent: "claude", created_at: "2026-12-15T10:00:00Z" });
    createDispatch(root, { ...metaFor(ID_B), chat_id: chat.chat_id, agent: "codex", created_at: "2026-12-15T11:00:00Z" });
    appendItems(root, ID_A, [{ type: "user", text: "a", at: "2026-12-15T10:00:01Z" },
      { type: "turn_end", at: "2026-12-15T10:00:02Z", ok: true, exit_code: 0, tokens: null }]);
    appendItems(root, ID_B, [{ type: "user", text: "b", at: "2026-12-15T11:00:01Z" },
      { type: "turn_end", at: "2026-12-15T11:00:02Z", ok: false, exit_code: 1, tokens: null }]);
    const chats = new Center(root).chats();
    assert.equal(chats.length, 2);
    const two = chats.find((c) => c.id === chat.chat_id)!;
    assert.equal(two.project, "p");
    assert.equal(two.title, "Two agents");
    assert.deepEqual(two.goals, ["p/t"]);
    assert.deepEqual([...two.agents].sort(), ["claude", "codex"]);
    assert.equal(two.state, "needs-you");
    assert.equal(two.last_at, listDispatches(root).map((v) => v.last_at).sort().pop()); // the newest dispatch
    const empty = chats.find((c) => c.id !== chat.chat_id)!;
    assert.equal(empty.state, "waiting");
    assert.equal(empty.last_at, empty.created_at);
    assert.deepEqual([two.archived, empty.archived], [false, true]);
    assert.ok(chats[0].last_at >= chats[1].last_at); // the newest activity first
  });
});

test("a chat whose runner died mid-turn is lost", () => {
  withStore((root) => {
    const chat = createChat(root, "p", "Died");
    createDispatch(root, { ...metaFor(ID_A), chat_id: chat.chat_id });
    appendItems(root, ID_A, [{ type: "user", text: "a", at: "2026-12-15T10:00:01Z" }]);
    fs.writeFileSync(path.join(dispatchDir(root, ID_A), "turn.lock"),
      JSON.stringify({ pid: deadPid(), started: "old", at: "t" }));
    assert.equal(new Center(root).chats()[0].state, "lost");
  });
});

// ---- chat files ----

function filesCenter() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "acc-files-")));
  const w = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  w("projects/demo/PROJECT.md", "---\nslug: demo\n---\n");
  w("projects/demo/goals/t1.md", "---\nstatus: active\nworktrees:\n  - code/r/t1\n---\nBody\n");
  w("projects/demo/goals/t2.md", "---\nstatus: active\nworktrees:\n  - code/r/gone\n---\n");
  w("projects/demo/notes/old.md", "old");
  w("projects/demo/notes/new.md", "new");
  fs.utimesSync(path.join(root, "projects/demo/notes/old.md"), 1000, 1000);
  w("projects/demo/code/r/main/f.md", "main file");
  w("projects/other/secret.md", "secret");
  fs.symlinkSync(path.join(root, "projects/other/secret.md"), path.join(root, "projects/demo/notes/link.md"));
  fs.symlinkSync(path.join(root, "projects/demo/code/r/main/f.md"), path.join(root, "projects/demo/notes/tomain.md"));
  const wt = path.join(root, "projects/demo/code/r/t1");
  fs.mkdirSync(wt, { recursive: true });
  const git = (...a: string[]) => spawnSync("git", a, { cwd: wt, encoding: "utf8" });
  git("init", "-q");
  w("projects/demo/code/r/t1/src/Widget.vue", "x");
  w("projects/demo/code/r/t1/README.md", "x");
  git("add", ".");
  w("projects/demo/code/r/t1/README.md", "changed");
  return { root, wt };
}

test("resolveProjectPath refuses dot-dot, symlinks to another project, and writes into main", () => {
  const { root } = filesCenter();
  const ok = (rel: string, write: boolean) => resolveProjectPath(root, "demo", rel, write);
  assert.equal(ok("projects/demo/goals/t1.md", false), path.join(root, "projects/demo/goals/t1.md"));
  assert.equal(ok("projects/demo/../other/secret.md", false), null);
  assert.equal(ok("projects/other/secret.md", false), null);
  assert.equal(ok("projects/demo/notes/link.md", false), null);
  assert.equal(ok("/etc/hosts", false), null);
  assert.equal(ok("projects/demo/goals/none.md", false), null);
  assert.equal(ok("projects/demo/goals", false), null, "a folder is not a file");
  assert.ok(ok("projects/demo/code/r/main/f.md", false), "read of main is allowed");
  assert.equal(ok("projects/demo/code/r/main/f.md", true), null);
  assert.equal(ok("projects/demo/notes/tomain.md", true), null);
  assert.ok(ok("projects/demo/code/r/t1/README.md", true));
  assert.equal(ok("projects/demo/goals", true), null, "a folder is not writable");
  assert.equal(resolveProjectPath(root, "../other", "projects/other/secret.md", false), null);
});

test("resolveProjectPath refuses case variants of main, code, and .git on a write", () => {
  const { root } = filesCenter();
  const w = (rel: string) => resolveProjectPath(root, "demo", rel, true);
  assert.equal(w("projects/demo/code/r/MAIN/f.md"), null);
  assert.equal(w("projects/demo/CODE/r/main/f.md"), null);
  assert.equal(w("projects/demo/code/r/t1/.GIT/config"), null);
  assert.equal(w("projects/demo/code/r/t1/.git/config"), null);
  assert.equal(fs.readFileSync(path.join(root, "projects/demo/code/r/main/f.md"), "utf8"), "main file");
});

test("projectDocs and searchFiles follow the attached goals", () => {
  const { root } = filesCenter();
  const chat = updateChat(root, createChat(root, "demo", "c").chat_id, (m) => {
    m.events.push({ type: "attach", goal: "demo/t1", by: "user", at: "1" }, { type: "attach", goal: "demo/t2", by: "user", at: "2" });
  });
  const docs = projectDocs(root, chat);
  assert.deepEqual(docs.slice(0, 2), ["projects/demo/goals/t1.md", "projects/demo/goals/t2.md"]);
  assert.ok(docs.indexOf("projects/demo/notes/new.md") < docs.indexOf("projects/demo/notes/old.md"));
  assert.equal(docs.at(-1), "projects/demo/PROJECT.md");
  assert.deepEqual(searchFiles(root, chat, "WIDGET"), ["projects/demo/code/r/t1/src/Widget.vue"]);
  assert.ok(searchFiles(root, chat, "t1").includes("projects/demo/goals/t1.md"));
  assert.equal(searchFiles(root, chat, "").length <= 50, true);
  fs.writeFileSync(path.join(root, "projects/demo/code/r/t1/src/Fresh.vue"), "new");
  assert.deepEqual(searchFiles(root, chat, "fresh"), ["projects/demo/code/r/t1/src/Fresh.vue"]);
});

test("resolveChatPath finds the project file a path in the chat names", () => {
  const { root, wt } = filesCenter();
  const chat = updateChat(root, createChat(root, "demo", "c").chat_id, (m) => {
    m.events.push({ type: "attach", goal: "demo/t1", by: "user", at: "1" });
  });
  const r = (p: string) => resolveChatPath(root, chat, p);
  assert.equal(r("src/Widget.vue"), "projects/demo/code/r/t1/src/Widget.vue", "relative to an attached worktree");
  assert.equal(r("./README.md:12:3"), "projects/demo/code/r/t1/README.md", "a line and column end is dropped");
  assert.equal(r(path.join(wt, "src/Widget.vue")), "projects/demo/code/r/t1/src/Widget.vue", "absolute");
  assert.equal(r("goals/t1.md"), "projects/demo/goals/t1.md", "relative to the project");
  assert.equal(r("projects/demo/PROJECT.md"), "projects/demo/PROJECT.md", "relative to the center");
  assert.equal(r("src/Nope.vue"), null);
  assert.equal(r("../other/secret.md"), null);
  assert.equal(r(path.join(root, "projects/other/secret.md")), null, "another project's file");
  assert.equal(r("notes/link.md"), null, "a symlink out of the project");
});

test("fileDiff shows a file's changes against the last commit", () => {
  const { root, wt } = filesCenter();
  const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: wt, encoding: "utf8" });
  fs.writeFileSync(path.join(wt, "README.md"), "x\n");
  git("add", ".");
  git("commit", "-qm", "base");
  assert.equal(fileDiff(root, "demo", "projects/demo/code/r/t1/README.md"), "", "no changes");
  fs.writeFileSync(path.join(wt, "README.md"), "changed\n");
  const d = fileDiff(root, "demo", "projects/demo/code/r/t1/README.md") ?? "";
  assert.match(d, /^-x$/m);
  assert.match(d, /^\+changed$/m);
  fs.writeFileSync(path.join(wt, "src/New.ts"), "a\nb\n");
  assert.match(fileDiff(root, "demo", "projects/demo/code/r/t1/src/New.ts") ?? "", /^@@ -0,0 \+1,2 @@\n\+a\n\+b$/m, "untracked: all added");
  assert.equal(fileDiff(root, "demo", "projects/demo/notes/new.md"), null, "not in git");
  assert.equal(fileDiff(root, "demo", "projects/other/secret.md"), null, "outside the project");
});

/** filesCenter plus a committed worktree in demo and one in another project, both written by one chat's session. */
function writtenCenter() {
  const { root, wt } = filesCenter();
  const other = path.join(root, "projects/other/code/s/u1");
  const loose = path.join(root, "projects/other/code/s/u2");
  const run = (cwd: string, ...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" });
  const w = (f: string, text: string | Buffer) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  for (const dir of [other, loose]) {
    w(path.join(dir, "a.txt"), "1\n2\n3\n");
    w(path.join(dir, "gone.txt"), "g\n");
    w(path.join(dir, "bin.dat"), Buffer.from([0, 1, 2]));
    run(dir, "init", "-q");
    run(dir, "add", ".");
    run(dir, "commit", "-qm", "base");
  }
  run(wt, "commit", "-qm", "base");
  w(path.join(other, "a.txt"), "1\ntwo\n3\nfour\n");
  w(path.join(other, "bin.dat"), Buffer.from([0, 9, 9]));
  w(path.join(other, "new.txt"), "x\ny");
  fs.rmSync(path.join(other, "gone.txt"));
  const chat = createChat(root, "demo", "c");
  const harness = "bbbbbbbb-0000-0000-0000-000000000001";
  const written = [
    ...["a.txt", "bin.dat", "new.txt", "gone.txt", "never-made.txt"].map((f) => path.join(other, f)),
    path.join(wt, "README.md"), path.join(root, "projects/demo/notes/new.md"), path.join(root, "projects/other/secret.md"), "/etc/hosts",
  ];
  w(path.join(root, ".state/session-index", `${harness}.json`), JSON.stringify({
    v: 2, files: {}, last_item_at: null, subagents: [], complete: true,
    writes: Object.fromEntries(written.map((f) => [f, { count: 1, last_at: "2026-12-15T09:00:00Z" }])),
  }));
  const row = (id: string, dir: string, repo: string, branch: string, more: object = {}) =>
    ({ id, path: dir, repo, branch, is_main: false, missing: false, dirty: 0, untracked: 0, pr: null, merge: { state: "pushed" }, ...more });
  const snap = {
    sessions: [{ id: chat.chat_id, worktrees: ["demo/r/t1", "other/s/u1", "demo/r/main"] }],
    harness_sessions: [{ id: harness, chat_id: chat.chat_id }],
    worktrees: [
      row("demo/r/t1", wt, "r", "t1"),
      row("other/s/u1", other, "s", "u1", { dirty: 3 }),
      row("other/s/u2", loose, "s", "u2"),
      row("demo/r/main", path.join(root, "projects/demo/code/r/main"), "r", "main", { is_main: true }),
    ],
  };
  return { root, wt, other, loose, chat, snap, harness };
}

test("changedFiles groups a session's writes by worktree, in stage order, then the project's files", () => {
  const { root, chat, snap } = writtenCenter();
  assert.deepEqual(changedFiles(root, chat, snap), [
    // local changes sort before pushed (spec 8.2)
    { worktree: "other/s/u1", repo: "s", branch: "u1", files: [
      { path: "projects/other/code/s/u1/a.txt", added: 2, removed: 1 },
      { path: "projects/other/code/s/u1/bin.dat", added: null, removed: null },
      { path: "projects/other/code/s/u1/gone.txt", added: 0, removed: 1, deleted: true },
      { path: "projects/other/code/s/u1/new.txt", added: 2, removed: 0 },
    ] },
    { worktree: "demo/r/t1", repo: "r", branch: "t1", files: [{ path: "projects/demo/code/r/t1/README.md", added: 1, removed: 1 }] },
    { worktree: null, repo: null, branch: null, files: [{ path: "projects/demo/notes/new.md", added: null, removed: null }] },
  ]);
});

test("changedFiles of a session with no writes is empty", () => {
  const { root, chat, snap, harness } = writtenCenter();
  fs.rmSync(path.join(root, ".state/session-index", `${harness}.json`));
  assert.deepEqual(changedFiles(root, chat, snap), []);
});

test("a session's worktrees are read roots; other paths of another project are refused", () => {
  const { root, other, loose, chat, snap } = writtenCenter();
  const roots = sessionRoots(root, snap, chat.chat_id);
  assert.deepEqual(roots.sort(), [path.join(root, "projects/demo/code/r/t1"), other].sort(), "never a main checkout");
  const ok = (rel: string, write = false) => resolveProjectPath(root, "demo", rel, write, roots);
  assert.equal(ok("projects/other/code/s/u1/a.txt"), path.join(other, "a.txt"));
  assert.equal(ok("projects/other/code/s/u2/a.txt"), null, "a worktree the session did not write to");
  assert.equal(ok("projects/other/secret.md"), null);
  assert.equal(ok("projects/other/code/s/u1/../u2/a.txt"), null);
  assert.equal(ok("projects/other/code/s/u1/../../../secret.md"), null);
  fs.symlinkSync(path.join(loose, "a.txt"), path.join(other, "out.txt"));
  assert.equal(ok("projects/other/code/s/u1/out.txt"), null, "a symlink out of the worktree");
  assert.equal(ok("projects/other/code/s/u1/a.txt", true), null, "no save outside the project");
  assert.equal(resolveProjectPath(root, null, "projects/other/code/s/u1/a.txt", false, roots), path.join(other, "a.txt"));
  assert.ok(searchFiles(root, chat, "new.txt", roots).includes("projects/other/code/s/u1/new.txt"));
  assert.match(fileDiff(root, "demo", "projects/other/code/s/u1/a.txt", roots) ?? "", /^\+four$/m);
  assert.match(fileDiff(root, "demo", "projects/other/code/s/u1/gone.txt", roots) ?? "", /^-g$/m, "a deleted file has a diff");
  assert.equal(fileDiff(root, "demo", "projects/other/code/s/u2/gone.txt", roots), null);
  assert.equal(resolveChatPath(root, chat, path.join(other, "a.txt"), roots), "projects/other/code/s/u1/a.txt");
});

test("joinQueued numbers each message's attachments after the ones before and lists every line at the end", async () => {
  const { joinQueued } = await import("../dashboard/server/dispatch.ts");
  assert.equal(joinQueued(["plain"]), "plain");
  assert.equal(joinQueued(["a", "b"]), "a\n\nb");
  assert.equal(
    joinQueued([
      "see [Image #1] and [File #2]\n\n[Image #1]: /i/1.png\n[File #2]: /f/a.md",
      "no files",
      "then [Image #1]\n\n[Image #1]: /i/2.png",
    ]),
    "see [Image #1] and [File #2]\n\nno files\n\nthen [Image #3]\n\n[Image #1]: /i/1.png\n[File #2]: /f/a.md\n[Image #3]: /i/2.png",
  );
});

test("decodeText reads UTF-8, UTF-16 with a BOM, and Windows-1252, and refuses binary", () => {
  const d = (bytes: number[]) => decodeText(Uint8Array.from(bytes));
  assert.deepEqual(d([0x68, 0x69]), { text: "hi", encoding: "utf-8" });
  assert.deepEqual(d([0xef, 0xbb, 0xbf, 0x68]), { text: "h", encoding: "utf-8-bom" });
  assert.deepEqual(d([0xff, 0xfe, 0x68, 0x00]), { text: "h", encoding: "utf-16le" });
  assert.deepEqual(d([0xfe, 0xff, 0x00, 0x68]), { text: "h", encoding: "utf-16be" });
  assert.deepEqual(d([0x63, 0x61, 0x66, 0xe9, 0x80]), { text: "café€", encoding: "windows-1252" });
  assert.equal(d([0x89, 0x50, 0x00, 0x01]), null, "a NUL byte");
  assert.equal(d([0x89, 1, 2, 3, 4, 5, 6, 0x50]), null, "mostly control bytes");
  assert.equal(imageType("a/B.PNG"), "image/png");
  assert.equal(imageType("x.svg"), "image/svg+xml");
  assert.equal(imageType("x.pdf"), null);
});

test("claude parser reports the model of the turn", () => {
  const h = HARNESSES.claude;
  assert.equal(h.parseLine(fixtureLines("claude-turn.jsonl")[0]).model, "claude-opus-5-5");
  assert.equal(HARNESSES.codex.parseLine(fixtureLines("codex-turn.jsonl")[0]).model, undefined);
});

test("harness models come from the catalogs the harnesses keep on disk", async () => {
  const { harnessModels } = await import("../dashboard/server/models.ts");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "acc-models-"));
  try {
    assert.deepEqual(harnessModels(home), { claude: [], codex: [] }, "no catalogs: empty lists");
    const cat = path.join(home, ".claude", "cache", "model-catalog");
    fs.mkdirSync(cat, { recursive: true });
    fs.writeFileSync(path.join(cat, "x-cc.badges.json"), "{}");
    fs.writeFileSync(path.join(cat, "x-cc.json"), JSON.stringify({ catalog: { config: { models: [
      { id: "claude-old", name: "Old", section: "overflow" },
      { id: "claude-new", name: "New", section: "main" },
      { id: "-bad", name: "Bad", section: "main" },
    ] } } }));
    fs.mkdirSync(path.join(home, ".codex"));
    fs.writeFileSync(path.join(home, ".codex", "models_cache.json"), JSON.stringify({ models: [
      { slug: "b", display_name: "B", visibility: "list", priority: 2 },
      { slug: "hidden", display_name: "H", visibility: "hide", priority: 0 },
      { slug: "a", display_name: "A", visibility: "list", priority: 1 },
    ] }));
    assert.deepEqual(harnessModels(home), {
      claude: [{ id: "claude-new", name: "New" }, { id: "claude-old", name: "Old" }],
      codex: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    });
    fs.writeFileSync(path.join(home, ".codex", "models_cache.json"), "not json");
    assert.deepEqual(harnessModels(home).codex, [], "an unreadable cache gives an empty list");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("pasted images: stored by hash, checked by their bytes, named at the end of a message", async () => {
  const { imageDir, imageFile, saveImage, withImages } = await import("../dashboard/server/chat-images.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-images-"));
  try {
    assert.equal(imageDir({ ACC_IMAGE_DIR: "/x" }), "/x");
    assert.equal(imageDir({ HOME: "/h" }), "/h/.local/share/agent-control-center/chat-images");
    assert.equal(imageDir({ HOME: "/h", XDG_DATA_HOME: "/d" }), "/d/agent-control-center/chat-images");
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest")]);
    const name = saveImage(dir, png);
    assert.match(name, /^[0-9a-f]{64}\.png$/);
    assert.equal(saveImage(dir, png), name, "the same bytes reuse the file");
    assert.deepEqual(fs.readdirSync(dir), [name], "no temporary file stays");
    assert.throws(() => saveImage(dir, Buffer.from("<svg/>")), /only PNG/);
    assert.throws(() => saveImage(dir, Buffer.alloc(0)), /empty/);
    assert.equal(imageFile(dir, name)?.type, "image/png");
    assert.equal(imageFile(dir, "../etc/passwd"), null);
    assert.equal(imageFile(dir, `${"0".repeat(64)}.png`), null, "a name with no file");
    assert.equal(withImages(dir, "hi", []), "hi");
    assert.equal(withImages(dir, "see [Image #2] and [Image #1]\n", [{ n: 2, name }, { n: 1, name }]),
      `see [Image #2] and [Image #1]\n\n[Image #1]: ${path.join(dir, name)}\n[Image #2]: ${path.join(dir, name)}`);
    assert.throws(() => withImages(dir, "x", [{ n: 1, name: `${"0".repeat(64)}.png` }]), /no pasted image/);
    assert.throws(() => withImages(dir, "x", [{ n: 0, name }]), /no pasted image/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("attached files: any type, kept under their name, named with the images at the end of a message", async () => {
  const { safeName, saveUpload, uploadFile, withAttachments } = await import("../dashboard/server/chat-images.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-files-"));
  try {
    assert.equal(safeName("report final.pdf"), "report final.pdf");
    assert.equal(safeName("../../.env"), "file.env");
    assert.equal(safeName("a/b/c:d?.txt"), "c_d_.txt");
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest")]);
    const img = saveUpload(dir, png, "shot.png");
    assert.equal(img.kind, "image", "an image goes in with the pasted images");
    const doc = saveUpload(dir, Buffer.from("hello"), "notes.txt");
    assert.equal(doc.kind, "file");
    assert.match(doc.name, /^files\/[0-9a-f]{64}\/notes\.txt$/);
    assert.equal(saveUpload(dir, Buffer.from("hello"), "notes.txt").name, doc.name, "the same bytes and name reuse the file");
    assert.throws(() => saveUpload(dir, Buffer.alloc(0), "x"), /empty/);
    const stored = uploadFile(dir, doc.name)!;
    assert.equal(fs.readFileSync(stored, "utf8"), "hello");
    assert.equal(uploadFile(dir, "files/../../etc/passwd"), null);
    assert.equal(uploadFile(dir, `files/${"0".repeat(64)}/x.txt`), null, "a name with no file");
    const project = (rel: string) => (rel === "projects/p/goals/t.md" ? "/c/projects/p/goals/t.md" : null);
    assert.equal(withAttachments(dir, "hi", [], [], project), "hi");
    assert.equal(withAttachments(dir, "see [File #2], [Image #1], [File #3]", [{ n: 1, name: img.name }],
      [{ n: 3, path: "projects/p/goals/t.md" }, { n: 2, name: doc.name }], project),
      `see [File #2], [Image #1], [File #3]\n\n[Image #1]: ${path.join(dir, img.name)}\n[File #2]: ${stored}\n[File #3]: /c/projects/p/goals/t.md`);
    assert.throws(() => withAttachments(dir, "x", [], [{ n: 1, path: "projects/other/x.md" }], project), /no attached file/);
    assert.throws(() => withAttachments(dir, "x", [], [{ n: 0, name: doc.name }], project), /bad file number/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("chat titles: when a run is due, how the reply and the context read, which title shows", async () => {
  const { titleDue, parseTitle, titleContext } = await import("../dashboard/server/chat-title.ts");
  const { displayTitle } = await import("../dashboard/server/chat.ts");
  assert.deepEqual([0, 1, 2, 4].map((n) => titleDue(n, undefined)), [false, true, true, true]);
  assert.deepEqual([1, 4, 5, 9, 10].map((n) => titleDue(n, 1)), [false, false, true, true, true]);
  assert.deepEqual([5, 9, 10].map((n) => titleDue(n, 5)), [false, false, true]);
  assert.equal(titleDue(12, 7), true);
  assert.equal(parseTitle('\n**Title:** "Fix the login page test."\nmore'), "Fix the login page test");
  assert.equal(parseTitle("“RFC 15417 duration metrics”"), "RFC 15417 duration metrics");
  assert.equal(parseTitle("  \n"), null);
  assert.equal(parseTitle("x".repeat(100))?.length, 80);
  assert.equal(titleContext([]), "");
  assert.equal(titleContext([{ who: "user", text: " Fix it " }, { who: "agent", text: "Done" }]), "User: Fix it\n\nAgent: Done");
  const many = Array.from({ length: 20 }, (_, i) => ({ who: "agent" as const, text: `${i}`.repeat(1500) }));
  const ctx = titleContext([{ who: "user", text: "first" }, ...many]);
  assert.ok(ctx.startsWith("User: first\n\n") && ctx.endsWith("19".repeat(750)) && ctx.length <= 8000);
  assert.equal(displayTitle({ title: "First line", auto_title: null }), "First line");
  assert.equal(displayTitle({ title: "First line", auto_title: "Auto", title_source: "auto" }), "Auto");
  assert.equal(displayTitle({ title: "Mine", auto_title: "Auto", title_source: "user" }), "Mine");
});

test("ChatTitler saves the title from the command, keeps it on failure, and skips renamed chats", async () => {
  const { ChatTitler } = await import("../dashboard/server/chat-title.ts");
  const { createChat, readChat, updateChat } = await import("../dashboard/server/chat.ts");
  const { createDispatch, appendItems } = await import("../dashboard/server/dispatch.ts");
  const { setSummarizer } = await import("../dashboard/server/summarizer.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-title-"));
  try {
    const chat = createChat(root, "demo", "Fix the login page");
    const did = "44444444-4444-4444-8444-444444444444";
    createDispatch(root, { dispatch_id: did, agent: "claude", model: null, chat_id: chat.chat_id, cwd: root, session_id: did, created_at: "2026-12-21T10:00:00Z" });
    appendItems(root, did, [
      { type: "user", text: "Fix the login page", at: "2026-12-21T10:00:00Z" },
      { type: "agent", text: "Fixed the cookie name.", at: "2026-12-21T10:01:00Z" },
      { type: "turn_end", at: "2026-12-21T10:01:01Z", ok: true, exit_code: 0, tokens: null },
    ]);
    // The command checks that it got the title prompt and the messages.
    setSummarizer(root, { command: `in="$(cat)"; case "$in" in *"Reply with one line"*"User: Fix the login page"*) echo 'Title: "Login cookie fix"' ;; *) exit 1 ;; esac` });
    const run = (row: Record<string, unknown>) => new Promise<boolean>((resolve) => {
      const t = new ChatTitler(root, () => resolve(true));
      t.consider([{ id: chat.chat_id, state: "waiting", title_source: "auto", turns: 1, auto_title_turns: null, ...row }]);
      setTimeout(() => resolve(false), 2000);
    });
    assert.equal(await run({}), true);
    assert.deepEqual([readChat(root, chat.chat_id)?.auto_title, readChat(root, chat.chat_id)?.auto_title_turns], ["Login cookie fix", 1]);
    // A failed run keeps the title and records the turns.
    setSummarizer(root, { command: "exit 1" });
    assert.equal(await run({ turns: 5, auto_title_turns: 1 }), true);
    assert.deepEqual([readChat(root, chat.chat_id)?.auto_title, readChat(root, chat.chat_id)?.auto_title_turns], ["Login cookie fix", 5]);
    // Not due, working, or renamed: no run.
    setSummarizer(root, { command: "echo Other" });
    assert.equal(await run({ turns: 6, auto_title_turns: 5 }), false);
    assert.equal(await run({ turns: 10, auto_title_turns: 5, state: "working" }), false);
    updateChat(root, chat.chat_id, (m) => { m.title_source = "user"; });
    assert.equal(await run({ turns: 10, auto_title_turns: 5 }), false);
    // The snapshot row may lag a rename: the meta decides.
    assert.equal(await run({ turns: 10, auto_title_turns: 5, title_source: "auto" }), false);
    assert.equal(readChat(root, chat.chat_id)?.auto_title, "Login cookie fix");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("chat find: words in a chat's messages, with an excerpt of the newest match", async () => {
  const { findInChats, excerpt, findWords } = await import("../dashboard/server/chat-find.ts");
  const { createDispatch, appendItems } = await import("../dashboard/server/dispatch.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-find-"));
  try {
    const a = "55555555-5555-4555-8555-555555555551", b = "55555555-5555-4555-8555-555555555552";
    const c = "55555555-5555-4555-8555-555555555553";
    createDispatch(root, { dispatch_id: a, agent: "claude", model: null, chat_id: "chat-a", cwd: root, session_id: a, created_at: "2026-12-21T10:00:00Z" });
    createDispatch(root, { dispatch_id: b, agent: "claude", model: null, chat_id: "chat-b", cwd: root, session_id: b, created_at: "2026-12-21T10:00:00Z" });
    createDispatch(root, { dispatch_id: c, agent: "claude", model: null, cwd: root, session_id: c, created_at: "2026-12-21T10:00:00Z" });
    appendItems(root, a, [
      { type: "user", text: "Fix the Runs page", at: "2026-12-21T10:00:00Z" },
      { type: "tool", name: "Read", summary: "graph.ts", at: "2026-12-21T10:00:30Z" },
      { type: "agent", text: "The runs page now sorts by start time.", at: "2026-12-21T10:01:00Z" },
    ]);
    appendItems(root, b, [{ type: "user", text: "Rename the graph", at: "2026-12-21T10:00:00Z" }]);
    appendItems(root, c, [{ type: "user", text: "runs without a chat", at: "2026-12-21T10:00:00Z" }]);
    const hits = findInChats(root, ["RUNS", "graph"]);
    assert.deepEqual(hits.map((h) => h.id).sort(), ["chat-a", "chat-b"]);
    const ha = hits.find((h) => h.id === "chat-a")!;
    // Tool summaries do not count; the excerpt is from the newest message with the first word found.
    assert.deepEqual(ha.words, ["runs"]);
    assert.equal(ha.excerpt, "The runs page now sorts by start time.");
    assert.deepEqual(hits.find((h) => h.id === "chat-b")!.words, ["graph"]);
    assert.deepEqual(findInChats(root, []), []);
    // A later message shows up (the cache reads the file again when it changes).
    appendItems(root, b, [{ type: "agent", text: "Runs fine", at: "2026-12-21T10:02:00Z" }]);
    assert.deepEqual(findInChats(root, ["runs"]).find((h) => h.id === "chat-b")!.words, ["runs"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  const long = `${"alpha ".repeat(20)}needle ${"omega ".repeat(40)}`;
  const e = excerpt(long, long.indexOf("needle"), 6);
  assert.match(e, /^\.\.\.alpha .*needle .*omega\.\.\.$/);
  assert.ok(e.length < 170);
  assert.equal(excerpt("a short\n line", 2, 5), "a short line");
  assert.deepEqual(findWords([" A", "a", "", "b"]), ["a", "b"]);
});

test("chat find: the excerpt drops Markdown bold and code marks", async () => {
  const { excerpt } = await import("../dashboard/server/chat-find.ts");
  assert.equal(excerpt("**PR:** run `acc chat ls`", 0, 2), "PR: run acc chat ls");
});

// ---- terminal sessions ----

test("parseTranscript reads Claude messages and tools, not injected text, sidechains, or meta lines", () => {
  const lines = [
    { type: "user", timestamp: "2026-12-20T10:00:00.400Z", message: { role: "user", content: "Fix the header" } },
    { type: "user", timestamp: "2026-12-20T10:00:00.500Z", message: { content: "<command-name>/clear</command-name>" } },
    { type: "user", timestamp: "2026-12-20T10:00:00.600Z", isMeta: true, message: { content: "meta" } },
    { type: "assistant", timestamp: "2026-12-20T10:00:01Z", message: { content: [
      { type: "thinking", thinking: "x" },
      { type: "tool_use", name: "Edit", input: { file_path: "/a/b.ts" } },
      { type: "text", text: "Done." },
    ] } },
    { type: "assistant", timestamp: "2026-12-20T10:00:02Z", isSidechain: true, message: { content: [{ type: "text", text: "sub" }] } },
    { type: "user", timestamp: "2026-12-20T10:00:03Z", message: { content: [{ type: "tool_result", content: "ok" }] } },
    { type: "queue-operation", timestamp: "2026-12-20T10:00:04Z" },
  ].map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n";
  assert.deepEqual(parseTranscript("claude", lines), [
    { type: "user", text: "Fix the header", from: "terminal", at: "2026-12-20T10:00:00Z" },
    { type: "tool", name: "Edit", summary: "/a/b.ts", paths: ["/a/b.ts"], action: "edit", at: "2026-12-20T10:00:01Z" },
    { type: "agent", text: "Done.", at: "2026-12-20T10:00:01Z" },
  ]);
});

test("parseTranscript reads a Codex session file: user and assistant messages and tool calls", () => {
  const item = (timestamp: string, payload: object) => JSON.stringify({ timestamp, type: "response_item", payload });
  const text = [
    JSON.stringify({ timestamp: "2026-12-20T10:00:00Z", type: "session_meta", payload: { id: "t" } }),
    item("2026-12-20T10:00:00Z", { type: "message", role: "developer", content: [{ type: "input_text", text: "rules" }] }),
    item("2026-12-20T10:00:01Z", { type: "message", role: "user", content: [
      { type: "input_text", text: "# AGENTS.md instructions for /x" }, { type: "input_text", text: "<environment_context>x" }] }),
    item("2026-12-20T10:00:02Z", { type: "message", role: "user", content: [{ type: "input_text", text: "Run the tests" }] }),
    item("2026-12-20T10:00:03Z", { type: "function_call", name: "shell", arguments: '{"command":"npm test"}' }),
    item("2026-12-20T10:00:04Z", { type: "custom_tool_call", name: "exec", input: "ls -la" }),
    item("2026-12-20T10:00:05Z", { type: "message", role: "assistant", content: [{ type: "output_text", text: "All pass." }] }),
  ].join("\n");
  assert.deepEqual(parseTranscript("codex", text), [
    { type: "user", text: "Run the tests", from: "terminal", at: "2026-12-20T10:00:02Z" },
    { type: "tool", name: "shell", summary: "npm test", at: "2026-12-20T10:00:03Z" },
    { type: "tool", name: "exec", summary: "ls -la", at: "2026-12-20T10:00:04Z" },
    { type: "agent", text: "All pass.", at: "2026-12-20T10:00:05Z" },
  ]);
});

test("withTerminalTurns puts in the terminal's turns at their time and drops the chat's own turns", () => {
  const u = (text: string, at: string, from?: "terminal"): ChatItem => ({ type: "user", text, at, ...(from ? { from } : {}) });
  const a = (text: string, at: string): ChatItem => ({ type: "agent", text, at });
  const end = (at: string): ChatItem => ({ type: "turn_end", at, ok: true, exit_code: 0, tokens: null });
  const own = [u("chat 1", "2026-12-20T11:00:00Z"), a("reply 1", "2026-12-20T11:00:09Z"), end("2026-12-20T11:00:10Z"),
    u("chat 2", "2026-12-20T13:00:00Z")]; // running: no end yet
  const transcript = [
    u("before", "2026-12-20T10:00:00Z", "terminal"), a("ok before", "2026-12-20T10:00:05Z"),
    u("chat 1", "2026-12-20T11:00:01Z", "terminal"), a("reply 1", "2026-12-20T11:00:09Z"), a("late", "2026-12-20T11:00:11Z"),
    u("between", "2026-12-20T12:00:00Z", "terminal"),
    u("chat 2", "2026-12-20T13:00:01Z", "terminal"),
  ];
  const texts = withTerminalTurns(own, transcript).map((i) => (i.type === "user" || i.type === "agent" ? i.text : i.type));
  assert.deepEqual(texts, ["before", "ok before", "turn_end", "chat 1", "reply 1", "turn_end", "between", "turn_end", "chat 2"]);
  assert.equal(withTerminalTurns(own, []), own);
});

/** A process that is not a child of this test: a shell starts it in the background and exits. */
function orphanSleep(ignoreTerm = false): number {
  const body = ignoreTerm ? "trap '' TERM; exec sleep 60" : "exec sleep 60";
  const r = spawnSync("sh", ["-c", `(${body}) </dev/null >/dev/null 2>&1 & echo $!`], { encoding: "utf8" });
  return Number(r.stdout.trim());
}

function terminalRecord(root: string, sid: string, pid: number, over: Record<string, unknown> = {}) {
  fs.mkdirSync(path.join(root, ".state", "harness-sessions"), { recursive: true });
  fs.writeFileSync(path.join(root, ".state", "harness-sessions", `${sid}.json`), JSON.stringify({
    version: 1, session_id: sid, agent: "claude", mode: "interactive", state: "waiting", cwd: "/x",
    pid, pid_started: processStart(pid), ended_at: null, resume_command: `cd /x && claude --resume ${sid}`, ...over,
  }));
}

const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const tmpStore = () => {
  fs.mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
  return fs.mkdtempSync(path.join(ROOT, ".tmp", "takeover-"));
};

test("takeOver stops the terminal process of the chat's session and waits for it to exit", async () => {
  const root = tmpStore();
  const pid = orphanSleep();
  try {
    const chat = createChat(root, "p", "T");
    createDispatch(root, { ...metaFor(ID_A), chat_id: chat.chat_id, session_id: "sess-1" });
    terminalRecord(root, "sess-1", pid);
    assert.equal(chatTerminal(root, chat.chat_id)?.record.pid, pid);
    const r = await takeOver(root, chat.chat_id, 5000, 50);
    assert.deepEqual(r, { ok: true, pid });
    assert.equal(isAlive(pid), false);
    assert.equal(chatTerminal(root, chat.chat_id), null);
    assert.equal((await takeOver(root, chat.chat_id, 500, 50)).ok, false);
  } finally {
    try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("takeOver reports a process that does not exit and signals no pid it cannot prove", async () => {
  const root = tmpStore();
  const stubborn = orphanSleep(true);
  const other = orphanSleep();
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  try {
    await new Promise((r) => setTimeout(r, 200)); // the stubborn shell sets its trap before the signal
    const chat = createChat(root, "p", "T");
    createDispatch(root, { ...metaFor(ID_A), chat_id: chat.chat_id, session_id: "sess-1" });
    terminalRecord(root, "sess-1", stubborn);
    const r = await takeOver(root, chat.chat_id, 400, 50);
    assert.equal(r.ok, false);
    assert.match((r as { error: string }).error, /did not stop within 0 seconds/);
    assert.equal(isAlive(stubborn), true);
    // A reused pid: the start time differs, so it is not the session's process.
    terminalRecord(root, "sess-1", other, { pid_started: "Mon Jan  1 00:00:00 2001" });
    assert.equal((await takeOver(root, chat.chat_id, 400, 50)).ok, false);
    // No start time: nothing proves it is the same process.
    terminalRecord(root, "sess-1", other, { pid_started: null });
    assert.equal((await takeOver(root, chat.chat_id, 400, 50)).ok, false);
    // A dispatched or ended record is not a terminal.
    terminalRecord(root, "sess-1", other, { mode: "dispatched" });
    assert.equal((await takeOver(root, chat.chat_id, 400, 50)).ok, false);
    terminalRecord(root, "sess-1", other, { ended_at: "2026-12-20T10:00:00Z" });
    assert.equal((await takeOver(root, chat.chat_id, 400, 50)).ok, false);
    assert.equal(isAlive(other), true);
    // A process this server started.
    terminalRecord(root, "sess-1", child.pid!);
    assert.equal((await takeOver(root, chat.chat_id, 400, 50)).ok, false);
    assert.equal(isAlive(child.pid!), true);
    // Another chat's terminal is not this chat's.
    const chat2 = createChat(root, "p", "U");
    terminalRecord(root, "sess-1", other);
    assert.equal((await takeOver(root, chat2.chat_id, 400, 50)).ok, false);
    assert.equal(isAlive(other), true);
  } finally {
    for (const p of [stubborn, other, child.pid!]) try { process.kill(p, "SIGKILL"); } catch { /* gone */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a scan gives a chat whose session runs in a terminal that session's state, a terminal mark, and the resume command", async () => {
  const root = tmpStore();
  const pid = orphanSleep();
  try {
    const chat = createChat(root, "p", "T");
    createDispatch(root, { ...metaFor(ID_A), chat_id: chat.chat_id, session_id: ID_A, cwd: "/x y", created_at: new Date().toISOString() });
    const c = new Center(root);
    // No record: the resume command is made from the dispatch.
    const before = c.chats(await c.sessions([], []))[0];
    assert.equal(before.state, "waiting");
    assert.equal(before.terminal, null);
    assert.equal(before.resume, `cd '/x y' && claude --resume ${ID_A}`);
    terminalRecord(root, ID_A, pid);
    const rows = await c.sessions([], []);
    const row = rows.find((r) => r.id === ID_A)!;
    assert.deepEqual([row.mode, row.state, row.terminal], ["interactive", "waiting", { pid }]);
    const now = c.chats(rows)[0];
    assert.equal(now.state, "waiting");
    assert.deepEqual(now.terminal, { session_id: ID_A, agent: "claude", pid, resume: `cd /x && claude --resume ${ID_A}` });
    assert.equal(now.resume, `cd /x && claude --resume ${ID_A}`);
    // The process is gone without an end event: the session is lost until the chat runs a turn or takes it over.
    process.kill(pid, "SIGKILL");
    await new Promise((r) => setTimeout(r, 200));
    const after = await c.sessions([], []);
    assert.equal(c.chats(after)[0].state, "lost");
    assert.equal(c.chats(after)[0].terminal, null);
    updateMeta(root, ID_A, (m) => ({ ...m, taken_at: new Date(Date.now() + 1000).toISOString() }));
    assert.equal(c.chats(await c.sessions([], []))[0].state, "waiting");
  } finally {
    try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** A center with one project "p", its goal "t", and a session record. */
function terminalCenter(rec: Record<string, unknown> = {}): { root: string; c: Center; list: () => Promise<Record<string, any>[]>; record: (over: Record<string, unknown>, id?: string) => void } {
  const root = tmpStore();
  fs.mkdirSync(path.join(root, "projects", "p", "goals"), { recursive: true });
  fs.writeFileSync(path.join(root, "projects", "p", "PROJECT.md"), "---\nslug: p\n---\n");
  fs.writeFileSync(path.join(root, "projects", "p", "goals", "t.md"), "---\nstatus: active\n---\n");
  fs.mkdirSync(path.join(root, ".state", "harness-sessions"), { recursive: true });
  const at = new Date().toISOString();
  const record = (over: Record<string, unknown>, id = ID_A) => fs.writeFileSync(path.join(root, ".state", "harness-sessions", `${id}.json`), JSON.stringify({
    version: 1, session_id: id, agent: "claude", mode: "interactive", goal: "p/t", state: "waiting", cwd: path.join(root, "projects", "p"),
    started_at: at, last_activity: at, turn_started: at, first_prompt: "Fix the login page", turns: 1, ...rec, ...over,
  }));
  record({});
  const c = new Center(root);
  return { root, c, record, list: async () => c.chats(await c.sessions([], [])) };
}

test("a harness session whose id is not a UUID reads as a chat with an empty log", () => {
  const { root, record } = terminalCenter();
  try {
    record({ session_id: "ses_1" }, "ses_1");
    const found = loadChat(root, "ses_1")!;
    assert.equal(found.views[0].id, "ses_1");
    assert.deepEqual(readItems(root, "ses_1"), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a terminal session is in the chat list without a stored chat, and keeps its id when it is stored", async () => {
  const { root, list } = terminalCenter();
  try {
    const [d, ...rest] = await list();
    assert.equal(rest.length, 0);
    assert.deepEqual([d.id, d.project, d.title, d.state, d.goals, d.agents, d.archived], [ID_A, "p", "Fix the login page", "waiting", ["p/t"], ["claude"], false]);
    const seen = loadChat(root, ID_A)!;
    assert.deepEqual([seen.chat.chat_id, seen.views[0].meta.session_id], [ID_A, ID_A]);
    assert.equal(listChats(root).length, 0, "a read stores nothing");
    assert.equal(storeChat(root, ID_A)!.chat_id, ID_A);
    assert.equal(storeChat(root, ID_A)!.chat_id, ID_A);
    assert.equal(listDispatches(root).length, 1, "stored once");
    const [s, ...more] = await list();
    assert.equal(more.length, 0, "one row, not two");
    assert.deepEqual([s.id, s.title, s.state, s.goals, s.last_at], [d.id, d.title, d.state, d.goals, d.last_at], "storing it is not activity");
    assert.equal(loadChat(root, "../x"), null);
    assert.equal(storeChat(root, "nope"), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a stored terminal session that ended shows as ended, not as waiting", async () => {
  const { root, list, record } = terminalCenter();
  try {
    storeChat(root, ID_A);
    record({ ended_at: new Date().toISOString(), end_reason: "exited" });
    assert.equal((await list())[0].state, "ended");
    // The record is gone by age.
    fs.rmSync(path.join(root, ".state", "harness-sessions", `${ID_A}.json`));
    assert.equal((await list())[0].state, "ended");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an archived terminal session stays archived until a later turn", async () => {
  const { root, c, list, record } = terminalCenter();
  try {
    storeChat(root, ID_A);
    const past = (s: number) => new Date(Date.now() + s * 1000).toISOString();
    updateChat(root, ID_A, (m) => { m.archived_at = past(1); });
    assert.equal((await list())[0].archived, true);
    record({ ended_at: past(5), last_activity: past(5) });
    assert.equal((await list())[0].archived, true, "its end does not bring it back");
    record({ state: "lost", pid: 999999, pid_started: "x", last_activity: past(5) });
    assert.equal((await c.assemble({ worktrees: [], repos: [], errors: [], at: null, seconds: 0 } as any)).counts.waiting_sessions, 0);
    record({ state: "working", turn_started: past(9), last_activity: past(9), pid: process.pid, pid_started: null });
    assert.equal((await list())[0].archived, false, "a new turn does, while it runs");
    record({ state: "waiting", turn_started: past(9), last_activity: past(12) });
    assert.equal((await list())[0].archived, false, "and after it ends");
    updateMeta(root, listDispatches(root)[0].id, (m) => ({ ...m, taken_at: past(20) }));
    const [taken] = await list();
    assert.equal((await c.sessions([], []))[0].mode, "dispatched");
    assert.equal(taken.archived, false, "and after Take over here");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a session outside every project can be archived and deleted", async () => {
  const { root, list, record } = terminalCenter();
  try {
    record({ goal: null, cwd: root });
    assert.equal((await list())[0].project, null);
    assert.equal(storeChat(root, ID_A)!.project, null);
    updateChat(root, ID_A, (m) => { m.archived_at = new Date(Date.now() + 1000).toISOString(); });
    assert.equal((await list())[0].archived, true);
    assert.equal(deleteChat(root, ID_A), true);
    assert.deepEqual(await list(), []);
    assert.deepEqual(fs.readdirSync(path.join(root, ".state", "harness-sessions")), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the state folders move to their current names, and a second run changes nothing", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-state-"));
  try {
    const st = (...p: string[]) => path.join(root, ".state", ...p);
    const put = (f: string, text: string) => {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, text);
    };
    migrateStateDirs(root);
    assert.equal(fs.existsSync(st()), false, "nothing to move writes nothing");
    put(st("sessions", "a.json"), "record a");
    put(st("sessions", "b.json"), "old b");
    put(st("harness-sessions", "b.json"), "new b");
    fs.utimesSync(st("sessions", "b.json"), 1000, 1000);
    put(st("chat", "a", "meta.json"), "stored a");
    put(st("chat", "migrate.guard"), "");
    for (let i = 0; i < 2; i++) {
      migrateStateDirs(root);
      assert.deepEqual(fs.readdirSync(st("harness-sessions")).sort(), ["a.json", "b.json"]);
      assert.equal(fs.readFileSync(st("harness-sessions", "b.json"), "utf8"), "new b");
      assert.deepEqual(fs.readdirSync(st("sessions")), ["a"]);
      // A process from before the move still finds the session at the old path.
      assert.equal(fs.readFileSync(st("chat", "a", "meta.json"), "utf8"), "stored a");
    }
    // An old hook writes one more record later: the next run takes it, and the newer one stays.
    put(st("sessions", "a.json"), "later a");
    fs.utimesSync(st("harness-sessions", "a.json"), 1000, 1000);
    migrateStateDirs(root);
    assert.equal(fs.readFileSync(st("harness-sessions", "a.json"), "utf8"), "later a");
    assert.deepEqual(fs.readdirSync(st("sessions")), ["a"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const sec = (s: string) => Date.parse(s) / 1000;
const at = (hm: string) => `2026-12-22T${hm}:00Z`;

test("archivedNow: a turn that runs keeps the session archived; its end brings it back", () => {
  const rows = [{ mode: "dispatched", state: "working", turn_started: null }];
  assert.equal(archivedNow(null, turnAfter([at("13:00")], rows)), false);
  assert.equal(archivedNow(sec(at("12:00")), turnAfter([at("11:00"), null], rows)), true);
  assert.equal(archivedNow(sec(at("12:00")), turnAfter([at("12:00")], rows)), true);
  assert.equal(archivedNow(sec(at("12:00")), turnAfter([at("11:00"), at("12:01")], rows)), false);
});

test("turnAfter: a terminal turn counts from its start, in every state; older turns and activity do not", () => {
  const row = (state: string, turn_started: string) =>
    ({ mode: "interactive", state, turn_started, last_activity: at("14:00") });
  const archived = (r: object) => archivedNow(sec(at("12:00")), turnAfter([], [r]));
  for (const state of ["working", "needs-you", "waiting", "idle", "lost", "ended"]) {
    assert.equal(archived(row(state, at("11:00"))), true, `${state}: the turn started before the archive`);
    assert.equal(archived(row(state, at("13:00"))), false, `${state}: a later turn`);
  }
});

test("turnAfter: a row counts in dispatched mode too, as after Take over", () => {
  const archived = (turn_started: string) => archivedNow(sec(at("12:00")),
    turnAfter([at("11:00")], [{ mode: "dispatched", state: "waiting", turn_started } as object]));
  assert.equal(archived(at("13:00")), false, "a turn after the archive");
  assert.equal(archived(at("11:30")), true, "no turn after the archive");
});

test("snoozedUntil: in the future and no new turn since snoozing", () => {
  const m = { snoozed_until: at("15:00"), snoozed_at: at("12:00") };
  const ended = (end: string) => turnAfter([end], []);
  assert.equal(snoozedUntil(m, ended(at("11:00")), sec(at("13:00"))), at("15:00"));
  assert.equal(snoozedUntil(m, ended(at("12:30")), sec(at("13:00"))), null); // a turn ended after snoozing
  assert.equal(snoozedUntil(m, ended(at("11:00")), sec("2026-12-22T15:00:01Z")), null); // time is up
  assert.equal(snoozedUntil({}, ended(at("11:00")), 0), null);
  assert.equal(snoozedUntil({ snoozed_until: "junk", snoozed_at: "junk" }, ended(at("11:00")), 0), null);
});

test("snoozeTime: a time in the next 366 days", () => {
  const now = sec(at("12:00"));
  assert.equal(snoozeTime(at("13:00"), now), sec(at("13:00")));
  for (const bad of ["junk", at("11:00"), at("12:00"), "2028-01-01T00:00:00Z"]) assert.equal(snoozeTime(bad, now), null, bad);
});

test("a scan gives archived and snoozed_until from the turn ends of a chat", () => {
  withStore((root) => {
    const chat = createChat(root, "p", "Snoozed");
    createDispatch(root, { ...metaFor(ID_A), chat_id: chat.chat_id, created_at: "2026-12-15T10:00:00Z" });
    const until = new Date(Date.now() + 3_600_000).toISOString();
    updateChat(root, chat.chat_id, (m) => {
      m.archived_at = m.snoozed_at = "2026-12-15T11:00:00Z";
      m.snoozed_until = until;
    });
    const read = () => {
      const [c] = new Center(root).chats();
      return [c.archived, c.snoozed_until, c.origin];
    };
    appendItems(root, ID_A, [{ type: "user", text: "a", at: "2026-12-15T11:30:00Z" }]);
    assert.deepEqual(read(), [true, until, "app"], "a running turn");
    appendItems(root, ID_A, [{ type: "turn_end", at: "2026-12-15T11:31:00Z", ok: true, exit_code: 0, tokens: null }]);
    assert.deepEqual(read(), [false, null, "app"], "its end");
  });
});

describe("shellWriteTargets", () => {
  it("echo hi > notes.txt", () => {
    assert.deepEqual(shellWriteTargets("echo hi > notes.txt", "/w"), ["/w/notes.txt"]);
  });
  it("ls > /dev/null 2>&1", () => {
    assert.deepEqual(shellWriteTargets("ls > /dev/null 2>&1", "/w"), []);
  });
  it("cd /a/b && git commit -m x", () => {
    assert.deepEqual(shellWriteTargets("cd /a/b && git commit -m x", "/w"), ["/a/b"]);
  });
  it("git -C ../r status", () => {
    assert.deepEqual(shellWriteTargets("git -C ../r status", "/w/x"), []);
  });
  it("git -C ../r add .", () => {
    assert.deepEqual(shellWriteTargets("git -C ../r add .", "/w/x"), ["/w/r"]);
  });
  it("sed -i '' 's/a/b/' src/a.ts src/b.ts", () => {
    assert.deepEqual(shellWriteTargets("sed -i '' 's/a/b/' src/a.ts src/b.ts", "/w"), ["/w/src/a.ts", "/w/src/b.ts"]);
  });
  it("cp a.txt /t/dir/", () => {
    assert.deepEqual(shellWriteTargets("cp a.txt /t/dir/", "/w"), ["/t/dir/"]);
  });
  it("npm install && rm -rf dist", () => {
    assert.deepEqual(shellWriteTargets("npm install && rm -rf dist", "/w"), ["/w/dist"]);
  });
  it("cat a | tee -a log/out.txt", () => {
    assert.deepEqual(shellWriteTargets("cat a | tee -a log/out.txt", "/w"), ["/w/log/out.txt"]);
  });
  it("drops a target with an unexpanded $", () => {
    assert.deepEqual(shellWriteTargets('out=$(mktemp); ls > "$out"', "/w"), []);
    assert.deepEqual(shellWriteTargets("rm -rf $TMPDIR/x", "/w"), []);
    assert.deepEqual(shellWriteTargets('touch "${OUT}/a" b-$(date +%s)', "/w"), []);
    assert.deepEqual(shellWriteTargets("cd $R && rm a && git commit -m x && rm /abs/b", "/w"), ["/abs/b"]);
  });
  it("keeps a $ that the shell does not expand", () => {
    assert.deepEqual(shellWriteTargets("rm 'a.$id.ts' \\$b \"c\\$d\" e$", "/w"), ["/w/a.$id.ts", "/w/$b", "/w/c$d", "/w/e$"]);
  });
  it("git stash list and show are reads", () => {
    assert.deepEqual(shellWriteTargets("git stash list; git -C ../r stash show -p stash@{0}", "/w"), []);
    assert.deepEqual(shellWriteTargets("git stash push -u", "/w"), ["/w"]);
  });
  it("echo 'unterminated", () => {
    assert.deepEqual(shellWriteTargets("echo 'unterminated", "/w"), []);
  });
  it("git commit with a heredoc message, then rm", () => {
    const command = `git commit -m "$(cat <<'EOF'\nsay "hi, it's done\nEOF\n)" && rm -rf build`;
    assert.deepEqual(new Set(shellWriteTargets(command, "/w")), new Set(["/w", "/w/build"]));
  });
  it("heredoc with a redirect on the same line", () => {
    assert.deepEqual(shellWriteTargets(`cat <<EOF > out.txt\nhello "x"\nEOF`, "/w"), ["/w/out.txt"]);
  });
});

describe("transcript index", () => {
  const FIXTURE = path.join(ROOT, "tests/fixtures/transcripts/claude-writes.jsonl");
  const FULL = {
    "/w/repo/m.ts": { count: 1, last_at: "2026-01-01T10:00:00.000Z" },
    "/w/repo/a.ts": { count: 2, last_at: "2026-01-01T10:00:10.000Z" },
    "/w/repo/src/b.ts": { count: 1, last_at: "2026-01-01T10:00:04.000Z" },
    "/w/repo/notes.txt": { count: 1, last_at: "2026-01-01T10:00:06.000Z" },
    "/w/repo/n.ipynb": { count: 1, last_at: "2026-01-01T10:00:08.000Z" },
  };
  const copy = (root: string) => {
    const f = path.join(root, "proj", "sess.jsonl");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.copyFileSync(FIXTURE, f);
    return f;
  };
  const late = (at: string) => JSON.stringify({ type: "assistant", timestamp: at, cwd: "/w/repo", message: { role: "assistant",
    content: [{ type: "tool_use", id: "toolu_late", name: "Write", input: { file_path: "late.ts", content: "" } }] } }) + "\n";

  it("collects Write, Edit and Bash targets", () => withStore((root) => {
    const idx = refreshIndex(root, "s-1", [copy(root)]);
    assert.deepEqual(idx.writes, FULL);
    assert.deepEqual(idx.subagents, []);
    assert.equal(idx.last_item_at, "2026-01-01T10:00:13.000Z");
    assert.equal(idx.complete, true);
  }));

  it("goes on from the offsets when the budget runs out", () => withStore((root) => {
    const f = copy(root);
    const sub = path.join(root, "proj", "sess", "subagents", "agent-x.jsonl");
    fs.mkdirSync(path.dirname(sub), { recursive: true });
    fs.writeFileSync(sub, late("2026-01-01T11:00:00.000Z"));
    const full = refreshIndex(root, "s-2", [f, sub]);
    const size = fs.statSync(f).size;
    const left = Math.ceil(size * 0.65);
    let budget = { left };
    let idx = refreshIndex(root, "s-1", [f, sub], budget);
    assert.equal(idx.complete, false);
    assert.equal(budget.left, 0);
    assert.ok(idx.files[f].offset < size);
    assert.equal(idx.files[sub].offset, 0);
    budget = { left };
    idx = refreshIndex(root, "s-1", [f, sub], budget);
    assert.equal(idx.complete, true);
    assert.deepEqual(idx.writes, full.writes);
    assert.equal(idx.last_item_at, full.last_item_at);
    assert.deepEqual(readIndex(root, "s-1"), idx);
  }));

  it("reads only complete lines", () => withStore((root) => {
    const f = copy(root);
    const size = fs.statSync(f).size;
    const line = late("2026-01-01T10:00:20.000Z");
    fs.appendFileSync(f, line.slice(0, 40));
    let idx = refreshIndex(root, "s-1", [f]);
    assert.deepEqual(idx.writes, FULL);
    assert.equal(idx.files[f].offset, size);
    fs.appendFileSync(f, line.slice(40));
    idx = refreshIndex(root, "s-1", [f]);
    idx = refreshIndex(root, "s-1", [f]);
    assert.deepEqual(idx.writes["/w/repo/late.ts"], { count: 1, last_at: "2026-01-01T10:00:20.000Z" });
    assert.equal(Object.keys(idx.writes).length, 6);
  }));

  it("starts over when a file shrinks", () => withStore((root) => {
    const f = copy(root);
    refreshIndex(root, "s-1", [f]);
    fs.writeFileSync(f, fs.readFileSync(FIXTURE, "utf8").split("\n")[0] + "\n");
    const idx = refreshIndex(root, "s-1", [f]);
    assert.deepEqual(idx.writes, { "/w/repo/m.ts": FULL["/w/repo/m.ts"] });
    assert.equal(idx.last_item_at, "2026-01-01T10:00:00.000Z");
  }));

  it("starts over when a file is replaced by one of the same size or larger", () => withStore((root) => {
    const f = copy(root);
    refreshIndex(root, "s-1", [f]);
    const ino = fs.statSync(f).ino;
    const line = late("2026-01-01T12:00:00.000Z");
    const size = fs.statSync(f).size;
    const tmp = f + ".new";
    fs.writeFileSync(tmp, line + "\n".repeat(Math.max(0, size - line.length)));
    fs.renameSync(tmp, f);
    assert.notEqual(fs.statSync(f).ino, ino);
    assert.ok(fs.statSync(f).size >= size);
    const idx = refreshIndex(root, "s-1", [f]);
    assert.deepEqual(Object.keys(idx.writes), ["/w/repo/late.ts"]);
    assert.equal(idx.last_item_at, "2026-01-01T12:00:00.000Z");
  }));

  it("takes last_item_at from the newest entry", () => withStore((root) => {
    const f = copy(root);
    const sub = path.join(root, "proj", "sess", "subagents", "agent-x.jsonl");
    fs.mkdirSync(path.dirname(sub), { recursive: true });
    fs.writeFileSync(sub, late("2026-01-01T11:00:00.000Z"));
    const idx = refreshIndex(root, "s-1", [f, sub]);
    assert.equal(idx.last_item_at, "2026-01-01T11:00:00.000Z");
    assert.equal(idx.writes["/w/repo/late.ts"].count, 1);
  }));

  it("saves and reads back", () => withStore((root) => {
    assert.equal(readIndex(root, "s-1"), null);
    const idx = refreshIndex(root, "s-1", [copy(root)]);
    assert.deepEqual(readIndex(root, "s-1"), idx);
    assert.ok(fs.existsSync(path.join(root, ".state", "session-index", "s-1.json")));
  }));
});

describe("subagent records", () => {
  const MAIN = path.join(ROOT, "tests/fixtures/transcripts/claude-subagents.jsonl");
  const SUB = path.join(ROOT, "tests/fixtures/transcripts/claude-subagents/subagents/agent-abg1.jsonl");
  // The session's transcript and its subagent transcript; `lines` keeps only the first lines of the transcript.
  const copy = (root: string, lines?: number) => {
    const f = path.join(root, "proj", "sess.jsonl");
    const sub = path.join(root, "proj", "sess", "subagents", "agent-abg1.jsonl");
    fs.mkdirSync(path.dirname(sub), { recursive: true });
    const text = fs.readFileSync(MAIN, "utf8");
    fs.writeFileSync(f, lines === undefined ? text : text.split("\n").slice(0, lines).join("\n") + "\n");
    fs.copyFileSync(SUB, sub);
    return [f, sub];
  };
  const rec = (root: string, id: string) => refreshIndex(root, "s-1", copy(root)).subagents.find((r) => r.id === id);

  it("pairs a foreground subagent", () => withStore((root) => {
    assert.deepEqual(rec(root, "toolu_fg1"), {
      id: "toolu_fg1", description: "Search the fake repo", type: "Explore", background: false,
      started_at: "2026-02-01T10:00:00.000Z", ended_at: "2026-02-01T10:00:30.000Z", state: "done", result_chars: 224,
    });
  }));

  it("pairs a background subagent with its later result", () => withStore((root) => {
    const [f, sub] = copy(root);
    // The first pass reads only the start and the launch acknowledgement.
    const ackEnd = fs.readFileSync(f, "utf8").split("\n").slice(0, 4).join("\n").length + 1;
    let idx = refreshIndex(root, "s-1", [f, sub], { left: ackEnd });
    let bg = idx.subagents.find((r) => r.id === "toolu_bg1")!;
    assert.equal(bg.background, true);
    assert.equal(bg.ended_at, null);
    assert.equal(bg.result_chars, null);
    assert.equal(readSubagent(root, "s-1", "toolu_bg1", "working")!.record.state, "running");
    idx = refreshIndex(root, "s-1", [f, sub]);
    bg = idx.subagents.find((r) => r.id === "toolu_bg1")!;
    assert.deepEqual(bg, {
      id: "toolu_bg1", description: "Build the fake part", type: "general-purpose", background: true,
      started_at: "2026-02-01T10:01:00.000Z", ended_at: "2026-02-01T10:05:02.000Z", state: "done", result_chars: 23,
    });
    assert.deepEqual(readSubagent(root, "s-1", "toolu_bg1", "ended")!.result, "The fake part is built.");
    // A start in a subagent transcript pairs with its result in the session transcript.
    const nested = idx.subagents.find((r) => r.id === "toolu_nest1")!;
    assert.equal(nested.ended_at, "2026-02-01T10:06:00.000Z");
    // A file read again from the start adds no second record.
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").split("\n").slice(0, 2).join("\n") + "\n");
    idx = refreshIndex(root, "s-1", [f, sub]);
    assert.equal(idx.subagents.find((r) => r.id === "toolu_bg1"), undefined);
    fs.writeFileSync(f, fs.readFileSync(MAIN, "utf8"));
    idx = refreshIndex(root, "s-1", [f, sub]);
    assert.deepEqual(idx.subagents.map((r) => r.id), ["toolu_fg1", "toolu_bg1", "toolu_nest1", "toolu_err1", "toolu_bg2"]);
  }));

  it("marks an error result failed", () => withStore((root) => {
    assert.equal(rec(root, "toolu_err1")!.state, "failed");
    assert.equal(readSubagent(root, "s-1", "toolu_err1", null)!.result, "Agent type 'nope' not found.");
    assert.equal(rec(root, "toolu_nest1")!.state, "failed");
  }));

  it("keeps the full result text", () => withStore((root) => {
    refreshIndex(root, "s-1", copy(root));
    const got = readSubagent(root, "s-1", "toolu_fg1", "ended")!;
    assert.equal(got.result, "Summary of the fake search. ".repeat(8));
    assert.equal(got.result!.length, 224);
    assert.ok(fs.existsSync(path.join(root, ".state", "session-index", "s-1.subagents", "toolu_fg1.txt")));
    assert.equal(readSubagent(root, "s-1", "toolu_nope", "ended"), null);
    assert.equal(readSubagent(root, "s-2", "toolu_fg1", "ended"), null);
    assert.equal(readSubagent(root, "s-1", "../s-1", "ended"), null);
    const listed = listSubagents(root, "s-1", "ended", resultFirstLine);
    assert.equal(listed.find((r) => r.id === "toolu_fg1")!.first_line, "Summary of the fake search. ".repeat(8).trim());
    assert.deepEqual(listSubagents(root, "s-2", "ended", resultFirstLine), []);
  }));

  it("reads a result file for its first line again only when the file changed", (t) => withStore((root) => {
    refreshIndex(root, "s-1", copy(root));
    const lineOf = () => listSubagents(root, "s-1", "ended", resultFirstLine).find((r) => r.id === "toolu_fg1")!.first_line;
    lineOf();
    const reads = t.mock.method(fs, "readFileSync");
    const textReads = () => reads.mock.calls.filter((c) => String(c.arguments[0]).endsWith(".txt")).length;
    lineOf();
    assert.equal(textReads(), 0);
    fs.writeFileSync(path.join(root, ".state", "session-index", "s-1.subagents", "toolu_fg1.txt"), "A new report.\nMore.");
    assert.equal(lineOf(), "A new report.");
    assert.equal(textReads(), 1);
  }));

  it("unknown when the session ended with no result", () => withStore((root) => {
    // Before the notifications: the background subagent has no result yet.
    refreshIndex(root, "s-1", copy(root, 8));
    assert.equal(readSubagent(root, "s-1", "toolu_bg1", "waiting")!.record.state, "running");
    assert.equal(readSubagent(root, "s-1", "toolu_bg1", "ended")!.record.state, "unknown");
    assert.equal(readSubagent(root, "s-1", "toolu_bg1", null)!.record.state, "unknown");
    assert.equal(readSubagent(root, "s-1", "toolu_bg1", "ended")!.result, null);
    // A launch answer in a subagent transcript has no structured fields; it is still not the result.
    assert.equal(readSubagent(root, "s-1", "toolu_nest1", "working")!.record.state, "running");
  }));

  it("marks a stopped subagent failed", () => withStore((root) => {
    // It ended without finishing, so it is failed, not running, even while the session works.
    refreshIndex(root, "s-1", copy(root));
    const bg2 = readSubagent(root, "s-1", "toolu_bg2", "working")!;
    assert.equal(bg2.record.state, "failed");
    assert.equal(bg2.record.ended_at, "2026-02-01T10:06:30.000Z");
  }));

  it("keeps a result that names only its agent", () => withStore((root) => {
    // The notification names only the agent, and it is read before the subagent
    // transcript that ties the agent to its tool call.
    const f = path.join(root, "proj", "sess.jsonl");
    const sub = path.join(root, "proj", "sess", "subagents", "agent-ap1.jsonl");
    fs.mkdirSync(path.dirname(sub), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: "2026-02-01T10:09:00.000Z",
      content: "<task-notification>\n<task-id>ach1</task-id>\n<status>completed</status>\n<result>The child fake is done.</result>\n</task-notification>" }) + "\n");
    fs.writeFileSync(sub, [
      JSON.stringify({ type: "assistant", timestamp: "2026-02-01T10:08:00.000Z", message: { role: "assistant",
        content: [{ type: "tool_use", id: "toolu_ch1", name: "Agent", input: { description: "Child fake", prompt: "x" } }] } }),
      JSON.stringify({ type: "user", timestamp: "2026-02-01T10:08:01.000Z", message: { role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_ch1", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: ach1" }] }] } }),
    ].join("\n") + "\n");
    refreshIndex(root, "s-1", [f, sub]);
    const got = readSubagent(root, "s-1", "toolu_ch1", "ended")!;
    assert.equal(got.record.state, "done");
    assert.equal(got.record.background, true);
    assert.equal(got.result, "The child fake is done.");
    assert.ok(fs.existsSync(path.join(root, ".state", "session-index", "s-1.subagents", "agent-ach1.txt")));
  }));
});

describe("worktrees of written paths", () => {
  // A center-like tree: code/r/main, code/r/a, code/r/a-2, and a symlink to code.
  const tree = (root: string) => {
    const code = path.join(root, "projects", "p", "code", "r");
    for (const n of ["main", "a", "a-2"]) fs.mkdirSync(path.join(code, n, "src"), { recursive: true });
    fs.symlinkSync(path.join(root, "projects", "p", "code"), path.join(root, "link"));
    return [
      { id: "p/r/main", path: path.join(code, "main"), is_main: true },
      { id: "p/r/a", path: path.join(code, "a") },
      { id: "p/r/a-2", path: path.join(code, "a-2") },
    ];
  };

  it("maps an absolute path to the worktree that holds it", () => withStore((root) => {
    const wts = tree(root);
    fs.writeFileSync(path.join(wts[1].path, "src", "x.ts"), "");
    assert.equal(worktreeOf(path.join(wts[1].path, "src", "x.ts"), wts), "p/r/a");
    assert.equal(worktreeOf(wts[2].path, wts), "p/r/a-2");
  }));

  it("maps a path through a symlinked parent", () => withStore((root) => {
    const wts = tree(root);
    fs.writeFileSync(path.join(wts[2].path, "y.ts"), "");
    assert.equal(worktreeOf(path.join(root, "link", "r", "a-2", "y.ts"), wts), "p/r/a-2");
  }));

  it("maps a deleted file by its nearest existing parent", () => withStore((root) => {
    const wts = tree(root);
    assert.equal(worktreeOf(path.join(wts[1].path, "gone", "deeper", "z.ts"), wts), "p/r/a");
    assert.equal(worktreeOf(path.join(root, "link", "r", "a", "$W", "progress.md"), wts), "p/r/a");
  }));

  it("gives null in a main checkout and outside every worktree", () => withStore((root) => {
    const wts = tree(root);
    assert.equal(worktreeOf(path.join(wts[0].path, "src", "m.ts"), wts), null);
    assert.equal(worktreeOf(path.join(root, "projects", "p", "notes", "n.md"), wts), null);
    assert.equal(worktreeOf("/elsewhere/file.ts", wts), null);
  }));

  it("puts a session's written worktrees in the snapshot, and a goal's other ones in session_worktrees", async () => {
    const root = tmpStore();
    try {
      const pdir = path.join(root, "projects", "p");
      const code = path.join(pdir, "code", "r");
      for (const n of ["main", "a", "b"]) fs.mkdirSync(path.join(code, n), { recursive: true });
      fs.mkdirSync(path.join(pdir, "goals"), { recursive: true });
      fs.writeFileSync(path.join(pdir, "PROJECT.md"), "---\nslug: p\n---\n");
      fs.writeFileSync(path.join(pdir, "goals", "t.md"), "---\nstatus: active\nworktrees:\n  - code/r/a\n---\n");
      const wt = (name: string) => ({ id: `p/r/${name}`, project: "p", repo: "r", name, path: path.join(code, name), is_main: name === "main", missing: false });
      const wts = [wt("main"), wt("a"), wt("b")];
      const write = (at: string, file: string) => JSON.stringify({ type: "assistant", timestamp: at, cwd: code, message: { role: "assistant",
        content: [{ type: "tool_use", id: `toolu_${at.slice(17, 19)}`, name: "Write", input: { file_path: file, content: "x" } }] } });
      const transcript = path.join(root, "proj", "s-1.jsonl");
      fs.mkdirSync(path.dirname(transcript), { recursive: true });
      fs.writeFileSync(transcript, [
        write("2026-12-22T10:00:01.000Z", path.join(code, "a", "x.ts")),
        write("2026-12-22T10:00:02.000Z", path.join(code, "main", "m.ts")),
        write("2026-12-22T10:00:03.000Z", path.join(code, "b", "new", "y.ts")),
        write("2026-12-22T10:00:04.000Z", path.join(code, "a", "x.ts")),
        write("2026-12-22T10:00:05.000Z", path.join(code, "b", "z.ts")),
      ].join("\n") + "\n");
      fs.mkdirSync(path.join(root, ".state", "harness-sessions"), { recursive: true });
      const at = new Date().toISOString();
      fs.writeFileSync(path.join(root, ".state", "harness-sessions", "s-1.json"), JSON.stringify({
        version: 1, session_id: "s-1", agent: "claude", mode: "interactive", goal: "p/t", state: "waiting", cwd: path.join(code, "a"),
        started_at: at, last_activity: at, first_prompt: "Do it", turns: 1, transcript_path: transcript,
      }));
      storeChat(root, "s-1");
      updateChat(root, "s-1", (m) => { m.events.push({ type: "attach", goal: "p/t", by: "user", at }); });
      const c = new Center(root);
      const rows = await c.sessions(wts, []);
      const row = rows.find((r) => r.id === "s-1")!;
      assert.deepEqual(row.writes, [
        { worktree_id: "p/r/b", count: 2, last_at: "2026-12-22T10:00:05.000Z" },
        { worktree_id: "p/r/a", count: 2, last_at: "2026-12-22T10:00:04.000Z" },
      ]);
      assert.equal(row.last_item_at, "2026-12-22T10:00:05.000Z");
      const chats = c.chats(rows);
      const chat = chats.find((x) => x.id === "s-1")!;
      assert.deepEqual(chat.worktrees, ["p/r/b", "p/r/a"]);
      assert.equal(chat.last_item_at, "2026-12-22T10:00:05.000Z");
      const goals = c.goals([{ slug: "p", dir: pdir, status: "active", tracker: null }], wts, rows, chats);
      const goal = goals.find((g) => g.id === "p/t")!;
      assert.deepEqual(goal.worktree_ids, ["p/r/a"]);
      assert.deepEqual(goal.session_worktrees, ["p/r/b"]);
      // The scan does not read the index again when nothing changed.
      const again = (await c.sessions(wts, [])).find((r) => r.id === "s-1")!;
      assert.deepEqual(again.writes, row.writes);
      // Detached: the session's worktrees leave session_worktrees, though its record still names the goal.
      updateChat(root, "s-1", (m) => { m.events.push({ type: "detach", goal: "p/t", by: "user", at: new Date().toISOString() }); });
      const rows2 = await c.sessions(wts, []);
      const detached = c.goals([{ slug: "p", dir: pdir, status: "active", tracker: null }], wts, rows2, c.chats(rows2));
      assert.deepEqual(detached.find((g) => g.id === "p/t")!.session_worktrees, []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

test("a session whose index the pass did not read to the end takes last_item_at from its transcript's mtime", async () => {
  const root = tmpStore();
  try {
    const transcript = path.join(root, "proj", "s-2.jsonl");
    fs.mkdirSync(path.dirname(transcript), { recursive: true });
    const line = (i: number) => JSON.stringify({ type: "user", timestamp: `2026-12-22T10:00:0${i}.000Z`, message: { role: "user", content: "x".repeat(200) } });
    fs.writeFileSync(transcript, [1, 2, 3, 4].map(line).join("\n") + "\n");
    const mt = new Date("2026-12-22T11:30:00.000Z");
    fs.utimesSync(transcript, mt, mt);
    fs.mkdirSync(path.join(root, ".state", "harness-sessions"), { recursive: true });
    const at = new Date().toISOString();
    fs.writeFileSync(path.join(root, ".state", "harness-sessions", "s-2.json"), JSON.stringify({
      version: 1, session_id: "s-2", agent: "claude", mode: "interactive", goal: null, state: "working", cwd: root,
      started_at: at, last_activity: at, turns: 1, transcript_path: transcript,
    }));
    const c = new Center(root);
    c.indexBytesPerPass = 300; // about one line of the four
    const row = (await c.sessions([], [])).find((r) => r.id === "s-2")!;
    const idx = readIndex(root, "s-2")!;
    assert.equal(idx.complete, false);
    assert.equal(idx.last_item_at, "2026-12-22T10:00:01.000Z");
    assert.equal(row.last_item_at, "2026-12-22T11:30:00.000Z");
    // Read to the end: the index's own time again.
    c.indexBytesPerPass = 1 << 20;
    const done = (await c.sessions([], [])).find((r) => r.id === "s-2")!;
    assert.equal(readIndex(root, "s-2")!.complete, true);
    assert.equal(done.last_item_at, "2026-12-22T10:00:04.000Z");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("working_item_at takes the log time only from the harness sessions that work now", async () => {
  const root = tmpStore();
  try {
    const at = new Date().toISOString();
    const transcript = (sid: string) => {
      const f = path.join(root, "proj", `${sid}.jsonl`);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ type: "user", timestamp: "2026-12-22T10:00:05.000Z", message: { role: "user", content: "x" } }) + "\n");
      return f;
    };
    const record = (sid: string) => {
      fs.mkdirSync(path.join(root, ".state", "harness-sessions"), { recursive: true });
      fs.writeFileSync(path.join(root, ".state", "harness-sessions", `${sid}.json`), JSON.stringify({
        version: 1, session_id: sid, agent: "claude", mode: "dispatched", goal: null, state: "waiting", cwd: root,
        started_at: at, last_activity: at, turns: 1, transcript_path: transcript(sid),
      }));
    };
    const c = new Center(root);
    const chatNow = async () => {
      const chats = c.chats(await c.sessions([], []));
      return chats.find((x) => x.id === chat.chat_id)!;
    };
    const chat = createChat(root, "p", "Two agents");
    // A finished Claude turn with a log time.
    createDispatch(root, { ...metaFor(ID_A), chat_id: chat.chat_id, agent: "claude", session_id: "sess-old", created_at: at });
    appendItems(root, ID_A, [{ type: "user", text: "a", at }, { type: "turn_end", at, ok: true, exit_code: 0, tokens: null }]);
    record("sess-old");
    // A Codex turn that runs: it has no log time.
    createDispatch(root, { ...metaFor(ID_B), chat_id: chat.chat_id, agent: "codex", session_id: "sess-codex", created_at: at });
    assert.ok(takeLock(root, ID_B, process.pid));
    let got = await chatNow();
    assert.equal(got.state, "working");
    assert.equal(got.last_item_at, "2026-12-22T10:00:05.000Z");
    assert.deepEqual(got.working_item_at, {});
    releaseLock(root, ID_B);
    // A Claude turn that no record names yet.
    createDispatch(root, { ...metaFor(ID_C), chat_id: chat.chat_id, agent: "claude", session_id: "sess-new", created_at: at });
    assert.ok(takeLock(root, ID_C, process.pid));
    got = await chatNow();
    assert.equal(got.state, "working");
    assert.deepEqual(got.working_item_at, {});
    // Its record arrives: the time is that session's, under its dispatch.
    record("sess-new");
    assert.deepEqual((await chatNow()).working_item_at, { [ID_C]: "2026-12-22T10:00:05.000Z" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("working_item_at is never earlier than the start of the current turn", async () => {
  const root = tmpStore();
  try {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const quiet = iso(now - 15 * 60_000);
    const start = iso(now);
    const record = (sid: string, over: Record<string, unknown>) => {
      const f = path.join(root, "proj", `${sid}.jsonl`);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ type: "user", timestamp: quiet, message: { role: "user", content: "x" } }) + "\n");
      fs.mkdirSync(path.join(root, ".state", "harness-sessions"), { recursive: true });
      fs.writeFileSync(path.join(root, ".state", "harness-sessions", `${sid}.json`), JSON.stringify({
        version: 1, session_id: sid, agent: "claude", goal: null, cwd: root, started_at: quiet, last_activity: start,
        turns: 1, transcript_path: f, ...over,
      }));
    };
    const c = new Center(root);
    const timesOf = async (id: string) => c.chats(await c.sessions([], [])).find((x) => x.id === id)!.working_item_at;
    // A turn of the page: its record still has the last turn; the dispatch has the new user item.
    const page = createChat(root, "p", "Page");
    createDispatch(root, { ...metaFor(ID_A), chat_id: page.chat_id, agent: "claude", session_id: "sess-page", created_at: quiet });
    record("sess-page", { mode: "dispatched", state: "waiting", turn_started: quiet });
    appendItems(root, ID_A, [{ type: "user", text: "a", at: quiet }, { type: "turn_end", at: quiet, ok: true, exit_code: 0, tokens: null },
      { type: "user", text: "b", at: start }]);
    assert.ok(takeLock(root, ID_A, process.pid));
    assert.deepEqual(await timesOf(page.chat_id), { [ID_A]: start });
    // A turn typed in a terminal: the record has turn_started.
    const term = createChat(root, "p", "Terminal");
    createDispatch(root, { ...metaFor(ID_B), chat_id: term.chat_id, agent: "claude", session_id: "sess-term", created_at: quiet });
    record("sess-term", { mode: "interactive", state: "working", turn_started: start });
    assert.deepEqual(await timesOf(term.chat_id), { [ID_B]: start });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("unansweredCount counts unresolved threads that end with someone else's comment", () => {
  const thread = (isResolved: boolean, ...authors: (string | null)[]) => ({ isResolved, comments: authors.map((author) => ({ author })) });
  assert.equal(unansweredCount([thread(true, "rev")], "me"), 0);
  assert.equal(unansweredCount([thread(false, "rev", "me")], "me"), 0);
  assert.equal(unansweredCount([thread(false, "me", "rev")], "me"), 1);
  assert.equal(unansweredCount([thread(false, null)], "me"), 1); // a deleted account is not the author
  assert.equal(unansweredCount([thread(false)], "me"), 0);
  assert.equal(unansweredCount([], "me"), 0);
});

// ---- goal and project summaries ----

test("parseGroupSummary keeps the first two sentences, at most 300 characters", async () => {
  const { parseGroupSummary } = await import("../dashboard/server/group-summaries.ts");
  assert.equal(parseGroupSummary("  The page lists goals.\nTests pass in scan.ts! Review is next. "), "The page lists goals. Tests pass in scan.ts!");
  assert.equal(parseGroupSummary("x".repeat(400))!.length, 300);
  assert.equal(parseGroupSummary(" \n "), null);
});

test("needsSummary runs for a changed goal text or newer session activity", async () => {
  const { needsSummary } = await import("../dashboard/server/group-summaries.ts");
  const stored = { activity_at: 100, body_hash: "a", ran_at: 1000 };
  const due = (activityAt: number | null, hash: string) => needsSummary(stored, { activityAt, hash }, 0, 5000);
  assert.equal(needsSummary(null, { activityAt: null, hash: "a" }, 900, 5000), true);
  assert.equal(due(100, "a"), false, "nothing changed, whatever the file time is");
  assert.equal(due(null, "a"), false);
  assert.equal(due(99, "a"), false);
  assert.equal(due(101, "a"), true);
  assert.equal(due(100, "b"), true);
});

test("needsSummary waits out the minimum interval between runs", async () => {
  const { needsSummary, GOAL_INTERVAL, PROJECT_INTERVAL } = await import("../dashboard/server/group-summaries.ts");
  assert.deepEqual([GOAL_INTERVAL, PROJECT_INTERVAL], [15 * 60, 30 * 60]);
  const stored = { activity_at: 100, body_hash: "a", ran_at: 1000 };
  const changed = { activityAt: 200, hash: "b" };
  assert.equal(needsSummary(stored, changed, GOAL_INTERVAL, 1000 + GOAL_INTERVAL - 1), false);
  assert.equal(needsSummary(stored, changed, GOAL_INTERVAL, 1000 + GOAL_INTERVAL), true);
});

test("isActive: only an active status gets a new summary", async () => {
  const { isActive } = await import("../dashboard/server/group-summaries.ts");
  assert.deepEqual(["active", "paused", "done", "abandoned", "none"].map((status) => isActive({ status })), [true, false, false, false, false]);
});

/** A center with one project and one goal, and the stored summaries of both when asked. */
function summaryCenter(root: string, stored: boolean) {
  const w = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  w("projects/p/PROJECT.md", "---\nslug: p\n---\n## Goal\nShip the page.\n");
  w("projects/p/goals/t.md", "---\nstatus: active\n---\n# Goal view\nAdd the view.\n");
  if (!stored) return;
  w(".state/goal-summaries/p__t.json", JSON.stringify({ text: "Goal line.", at: "2026-12-20T10:00:00Z", activity_at: 1 }));
  w(".state/project-summaries/p.json", JSON.stringify({ text: "Project line.", at: "2026-12-20T11:00:00Z", activity_at: 1 }));
}

const assembleBare = (root: string) =>
  new Center(root).assemble({ projects: [], repos: [], worktrees: [], errors: [], at: "2026-12-20T12:00:00Z", seconds: 0 });

test("the snapshot carries the stored goal and project summaries", async () => {
  const tmp = path.join(ROOT, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "summaries-"));
  try {
    summaryCenter(root, false);
    let snap = await assembleBare(root);
    assert.deepEqual([snap.goals[0].summary, snap.projects[0].summary], [null, null]);
    summaryCenter(root, true);
    snap = await assembleBare(root);
    assert.deepEqual(snap.goals[0].summary, { text: "Goal line.", at: "2026-12-20T10:00:00Z" });
    assert.deepEqual(snap.projects[0].summary, { text: "Project line.", at: "2026-12-20T11:00:00Z" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("group summaries run the command once per change, goals before their project", async () => {
  const { considerGroups } = await import("../dashboard/server/group-summaries.ts");
  const { Summarizer, setSummarizer } = await import("../dashboard/server/summarizer.ts");
  const tmp = path.join(ROOT, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "summaries-"));
  try {
    summaryCenter(root, false);
    const snap = await assembleBare(root);
    let done = 0;
    const s = new Summarizer(root, () => { done++; });
    const idle = async (n: number) => {
      const deadline = Date.now() + 10000;
      while (done < n) {
        if (Date.now() > deadline) assert.fail(`only ${done} of ${n} runs finished`);
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const stored = (rel: string) => path.join(root, ".state", rel);

    setSummarizer(root, { enabled: false, command: "echo Never." });
    considerGroups(s, snap);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(done, 0);
    assert.equal(fs.existsSync(stored("goal-summaries")), false);

    // The reply names what the command read.
    setSummarizer(root, { enabled: true, command: `in="$(cat)"; case "$in" in *"Goal summary: Saw the goal."*) echo 'Saw the project.' ;; *"Add the view."*) echo 'Saw the goal.' ;; *) exit 1 ;; esac` });
    considerGroups(s, snap);
    considerGroups(s, snap); // the same job is running: not queued again
    await idle(1);
    considerGroups(s, snap);
    await idle(2);
    considerGroups(s, snap);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(done, 2);
    assert.equal(JSON.parse(fs.readFileSync(stored("goal-summaries/p__t.json"), "utf8")).text, "Saw the goal.");
    assert.equal(JSON.parse(fs.readFileSync(stored("project-summaries/p.json"), "utf8")).text, "Saw the project.");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a new goal summary makes its project due, also when the project already read the old one", async () => {
  const { considerGroups } = await import("../dashboard/server/group-summaries.ts");
  const { Summarizer, setSummarizer } = await import("../dashboard/server/summarizer.ts");
  const tmp = path.join(ROOT, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "summaries-"));
  try {
    summaryCenter(root, false);
    const snap = await assembleBare(root);
    const goalStore = path.join(root, ".state", "goal-summaries", "p__t.json");
    const projectStore = path.join(root, ".state", "project-summaries", "p.json");
    const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
    const write = (f: string, v: object) => {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(v));
    };
    let done = 0;
    const s = new Summarizer(root, () => { done++; });
    const run = async () => {
      const want = done + 1;
      considerGroups(s, snap);
      const deadline = Date.now() + 10000;
      while (done < want) {
        if (Date.now() > deadline) assert.fail("no run finished");
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    setSummarizer(root, { command: "echo Line." });
    // The goal changed but ran just now, so the project does not wait for it.
    const goal = { text: "Old.", at: "2026-12-20T10:00:00Z", activity_at: 0, body_hash: "old", ran_at: Date.now() / 1000 };
    write(goalStore, goal);
    await run();
    assert.equal(done, 1);
    const first = read(projectStore);
    // The goal's next run ends; the project's interval is over.
    write(goalStore, { ...goal, text: "New.", at: "2026-12-20T10:15:00Z" });
    write(projectStore, { ...first, ran_at: 0 });
    await run(); // the goal is still inside its interval, so this run is the project's
    assert.notEqual(read(projectStore).body_hash, first.body_hash);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("session summaries run before group jobs, and the contexts hold what they should", async () => {
  const { considerGroups } = await import("../dashboard/server/group-summaries.ts");
  const { Summarizer, setSummarizer, contextFile, summaryFile } = await import("../dashboard/server/summarizer.ts");
  const tmp = path.join(ROOT, ".tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "summaries-"));
  try {
    summaryCenter(root, false);
    const w = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const goals = path.join(root, "projects", "p", "goals");
    w(path.join(goals, "t.md"), `---\nstatus: active\n---\n${"b".repeat(4000)}CUT\n`);
    w(path.join(goals, "old.md"), "---\nstatus: done\n---\n# Old goal\n");
    w(path.join(root, ".state", "goal-summaries", "p__old.json"), JSON.stringify({ text: "Finished line.", at: "2026-12-20T10:00:00Z" }));
    for (const [id, doing] of [["older", "Old work"], ["newer", "New work"]]) w(summaryFile(root, id), JSON.stringify({ doing, source: 0 }));
    w(contextFile(root, "wait"), "User: hi");
    const snap = await assembleBare(root);
    snap.sessions = [{ id: "c", goals: ["p/t"], last_at: "2026-12-20T12:00:00Z" }];
    snap.harness_sessions = [
      { id: "older", chat_id: "c", last_activity: "2026-12-20T10:00:00Z" },
      { id: "newer", chat_id: "c", last_activity: "2026-12-20T11:00:00Z" },
    ];
    const log = path.join(root, "stdin.log");
    setSummarizer(root, { command: `cat >>'${log}'; echo '====' >>'${log}'; echo 'Doing: A.'` });
    let done = 0;
    const s = new Summarizer(root, () => { done++; });
    let release = () => {};
    s.queueLater("first", () => new Promise<void>((r) => { release = r; }));
    considerGroups(s, snap);
    s.consider([{ id: "wait", state: "waiting" }]);
    release();
    const deadline = Date.now() + 10000;
    while (done < 3) {
      if (Date.now() > deadline) assert.fail(`only ${done} of 3 runs finished`);
      await new Promise((r) => setTimeout(r, 10));
    }
    const [session, goal] = fs.readFileSync(log, "utf8").split("====\n");
    assert.match(session, /User: hi/);
    assert.match(goal, /- Doing: New work\./);
    assert.doesNotMatch(goal, /Old work|CUT|status: active/);
    // The project waited for its goal; now it runs, without the finished goal.
    considerGroups(s, snap);
    while (done < 4) {
      if (Date.now() > deadline) assert.fail("the project did not run");
      await new Promise((r) => setTimeout(r, 10));
    }
    const project = fs.readFileSync(log, "utf8").split("====\n")[2];
    assert.match(project, /Goal summary: Doing: A\./);
    assert.doesNotMatch(project, /Finished line/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
