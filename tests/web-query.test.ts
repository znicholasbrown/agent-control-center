// Unit tests for the status page's filter query (dashboard/web-src/src/lib/query.ts).
// Run: tests/web-query.test.sh (node --test tests/web-query.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addToken, matchItem, parse, serialize, setProject, suggest, usedOn,
  type Facts, type Kind, type Page, type Token,
} from "../dashboard/web-src/src/lib/query.ts";
import { renderMarkdown } from "../dashboard/web-src/src/lib/markdown.ts";

const WT: Kind = { name: "worktree", is: { merged: "", open: "", local: "" }, has: { pr: "", goal: "" } };
const SESSION: Kind = { name: "session", is: { working: "" }, has: {} };
const page: Page = { kinds: [WT] };
const NOW = Date.parse("2026-12-08T12:00:00Z");
const facts = (o: Partial<Facts>): Facts => ({ project: [], repo: [], is: [], has: [], updated: null, text: [], ...o });
const a = facts({ project: ["billing"], repo: ["web-app"], is: ["open"], has: ["pr"], updated: "2026-12-07T12:00:00Z", text: ["invoices"] });
const b = facts({ project: ["docs"], repo: ["web"], is: ["merged"], has: ["goal"], updated: "2026-10-01T00:00:00Z", text: ["changelog"] });
const m = (q: string, f: Facts, k = WT, p = page) => matchItem(parse(q), f, k, p, NOW);

test("parse reads qualifiers, negation, quotes, and free text", () => {
  assert.deepEqual(parse('repo:web-app -is:merged "two words" -draft'), [
    { key: "repo", value: "web-app", neg: false },
    { key: "is", value: "merged", neg: true },
    { key: null, value: "two words", neg: false },
    { key: null, value: "draft", neg: true },
  ]);
  assert.deepEqual(parse("repo: foo:bar"), [{ key: null, value: "repo:", neg: false }, { key: null, value: "foo:bar", neg: false }]);
});

test("serialize puts qualifiers first and round-trips", () => {
  assert.equal(serialize(parse("runs project:cloud -is:merged")), "project:cloud -is:merged runs");
  assert.equal(serialize(parse(serialize(parse('"a b" repo:x')))), 'repo:x "a b"');
});

test("addToken and setProject edit the query", () => {
  assert.equal(addToken(parse("repo:x"), { key: "repo", value: "X", neg: false }).length, 1);
  assert.equal(setProject("project:a project:b runs", "c"), "project:c runs");
  assert.equal(setProject("project:a runs", null), "runs");
});

test("matchItem: any of for repeated project/repo/is, all of across keys", () => {
  assert.equal(m("repo:web-app repo:web", a), true);
  assert.equal(m("repo:web-app repo:web", b), true);
  assert.equal(m("repo:web-app is:merged", a), false);
  assert.equal(m("-is:merged", b), false);
  assert.equal(m("no:goal", a), true);
  assert.equal(m("no:goal", b), false);
  assert.equal(m("INVOICES", a), true);
  assert.equal(m("-invoices", a), false);
  assert.equal(m("updated:<7d", a), true);
  assert.equal(m("updated:>30d", b), true);
  assert.equal(m("updated:<7d", b), false);
});

test("tokens that do nothing on a page are ignored", () => {
  assert.equal(usedOn(parse("is:working")[0], page), false);
  assert.equal(m("is:working", a), true);
  assert.equal(m("project:other", a, WT, { kinds: [WT], scoped: true }), true);
});

test("on a mixed page, a positive token for another kind hides this kind", () => {
  const mixed: Page = { kinds: [WT, SESSION] };
  assert.equal(m("is:working", a, WT, mixed), false);
  assert.equal(m("-is:working", a, WT, mixed), true);
  assert.equal(m("is:working", facts({ is: ["working"] }), SESSION, mixed), true);
});

test("suggest lists values with counts and qualifiers", () => {
  const items = [{ facts: a, kind: WT }, { facts: b, kind: WT }];
  const repos = suggest("repo:we", parse("repo:web-app"), items, page, NOW);
  assert.equal(repos[0].title, "Repos");
  assert.deepEqual(repos[0].items.map((s) => [s.insert, s.count, !!s.inQuery]), [["repo:web", 1, false], ["repo:web-app", 1, true]]);
  assert.deepEqual(suggest("-is:", [], items, page, NOW)[0].items.map((s) => s.insert), ["-is:merged", "-is:open", "-is:local"]);
  assert.deepEqual(suggest("", [], items, page, NOW).map((s) => s.title), ["Qualifiers"]);
  const word = suggest("doc", [], items, page, NOW);
  assert.deepEqual(word[0].items.map((s) => s.insert), ["project:docs"]);
});

test("suggest counts with the list's own match rule when given one", () => {
  const items = [{ facts: a, kind: WT }, { facts: b, kind: WT }];
  const onlyA = (q: Token[], i: { facts: typeof a }) => i.facts === a && matchItem(q, i.facts, WT, page, NOW);
  const repos = suggest("repo:", [], items, page, NOW, undefined, onlyA);
  assert.deepEqual(repos[0].items.map((s) => s.count), [1]);
});

test("goal file view drops headings with no content", () => {
  const md = "# t\n\n## Goal\n\n## Current state\n\n<!-- fill in -->\n\n## Done\n\nShipped.\n\n### Notes\n\n## Parent\n\n### Empty child\n";
  assert.equal(renderMarkdown(md).html, "<h3>t</h3><h4>Done</h4><p>Shipped.</p>");
});
