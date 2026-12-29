// Control-center dashboard: a loopback web page over the scanner.
//
// One process. A background loop keeps two caches warm:
//   - the git pass (worktrees, merge state), every --local-every seconds
//   - the network pass (git fetch, GitHub PRs and releases), every --network-every
// Every page request re-reads goal files and sessions, which is cheap, so a
// status change or a new session shows within a few seconds.
//
// Security: binds 127.0.0.1 only; rejects requests whose Host or Origin is
// not this server; every POST needs the per-process token that is written
// into the page. No sign-in, because only this machine can connect.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { PageServer } from "../web-src/dev-server.ts";
import type { Obj } from "./util.ts";
import type { GitScan } from "./scan.ts";
import { Center } from "./scan.ts";
import * as actions from "./actions.ts";
import { iconFile, readIndex } from "./icons.ts";
import { listSubagents, readSubagent } from "./transcript-index.ts";
import { firstLine } from "../web-src/src/lib/subagents.ts";
import * as summarizer from "./summarizer.ts";
import { readSettings, setSnoozeRule, snoozeRule } from "./settings.ts";
import { ChatTitler } from "./chat-title.ts";
import { considerGroups } from "./group-summaries.ts";
import * as newProject from "./new-project.ts";
import * as newGoal from "./new-goal.ts";
import { SNOOZE_MAX_DAYS, snoozeTime } from "./queue-state.ts";
import { attachedGoals, ID_RE as CHAT_ID, loadChat, storeChat } from "./chat.ts";
import { IMAGE_MAX, imageDir, imageFile, saveImage, saveUpload, uploadFile, withAttachments, type FileRef } from "./chat-images.ts";
import { changedFiles, decodeText, fileDiff, imageType, projectDocs, resolveChatPath, resolveProjectPath, searchFiles, sessionRoots } from "./chat-files.ts";
import { noticeOf, NoticeWatch } from "./notices.ts";
import { findInChats } from "./chat-find.ts";
import { readTranscript, withTerminalTurns } from "./chat-transcript.ts";
import { chatTerminal, readRecord, takeOver } from "./terminal.ts";
import { cancelLogin, loginStatuses, readLogin, sendLoginCode, startLogin } from "./login.ts";
import { HARNESSES, takesDuring } from "./harness.ts";
import { harnessModels } from "./models.ts";
import { dequeue, takeBack, dispatchDir, type DispatchMeta, isIsolated, lockState, readItems, readMeta, readQueue, updateMeta } from "./dispatch.ts";
import type { ChatItem } from "./dispatch-types.ts";
import { fileURLToPath } from "node:url";
import { ValueError, asciiJson, isFile, iso, now, pyStr, truthy } from "./util.ts";

// bin/acc of the checkout this server runs from (dashboard/server -> ../../bin/acc).
const ACC_BIN = fileURLToPath(new URL("../../bin/acc", import.meta.url));
const HTML = "text/html; charset=utf-8";
// connect-src: the page's live-reload socket runs on the server's own port.
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:;"
  + " manifest-src 'self' data:;"
  + " connect-src 'self' ws://127.0.0.1:* ws://localhost:*; frame-ancestors 'none'";
// Icon files come from other repos. Served alone, an SVG is a document at this
// origin, so it gets no script and no outside loads even if the import check missed one.
const ICON_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
const GOAL_ID = /^([a-z0-9][a-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const FILE_MAX = 1 << 20;
// The largest file /api/file/raw sends (images and downloads).
const RAW_MAX = 50 << 20;
// A save carries the text as JSON, which can be several times its byte size.
const SAVE_BODY_MAX = 8 << 20;
// A pasted image comes as base64 in JSON: 4/3 of its size, plus a little.
const IMAGE_BODY_MAX = Math.ceil(IMAGE_MAX / 3) * 4 + 4096;
const LOGIN_CODE = /^\S{1,2000}$/;
const PING_MS = 20_000;
const CHANGE_CHECK_MS = 2_000;
const NOTICE_CHECK_MS = 4_000;
// A page reload closes and opens the notices stream: what changed in between still counts.
const NOTICE_GAP_SECONDS = 30;

export class State {
  center: Center;
  localEvery: number;
  networkEvery: number;
  network: boolean;
  git: GitScan | null = null;
  gitRunning = false;
  wantNetwork: boolean;
  wantRefresh = false;
  refreshNow = false;        // the refresh button: fetch even when the caches are recent
  lastNet = 0;               // start of the last network pass
  assembled: { at: number; snap: Obj } | null = null;
  log: Obj[] = [];           // recent actions, newest first
  lastView = 0;              // last /api/state request or events stream close
  idleAfter = 900;           // stop background passes when no page has looked for this long
  gitPasses = 0;
  streams = new Set<ServerResponse>();
  // Open /api/notices streams. They are not viewers: a hidden tab holds one, and
  // starts no fetches and no git passes.
  noticeStreams = new Set<ServerResponse>();
  private notices = new NoticeWatch();
  private noticesAt = 0;     // the last notice check
  private noticing = false;
  version = 0;               // bumps when the snapshot changes; sent on /api/events
  summarizer: summarizer.Summarizer;
  titler: ChatTitler;
  port = 0;
  startedAt = now();
  startErrors: string[] = []; // errors from start-up steps; the page lists them with the scan errors
  private lastHash: string | null = null;
  private checking = false;
  private wakeSet = false;
  private wakeResolve: (() => void) | null = null;

  constructor(root: string, localEvery: number, networkEvery: number, network: boolean) {
    this.center = new Center(root);
    this.localEvery = localEvery;
    this.networkEvery = networkEvery;
    this.network = network;
    this.wantNetwork = false; // no start-up fetch: the first visible tab asks for one
    // A new summary changes the page: rebuild the snapshot and tell viewers.
    this.summarizer = new summarizer.Summarizer(this.center.root, () => {
      this.assembled = null;
      void this.checkChanged();
    });
    // A new chat title changes the page the same way.
    this.titler = new ChatTitler(this.center.root, () => {
      this.assembled = null;
      void this.checkChanged();
    });
  }

  wake(): void {
    this.wakeSet = true;
    this.wakeResolve?.();
  }

  private async waitWake(seconds: number): Promise<void> {
    if (!this.wakeSet) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, seconds * 1000);
        this.wakeResolve = () => {
          clearTimeout(t);
          resolve();
        };
      });
    }
    this.wakeResolve = null;
    this.wakeSet = false;
  }

  /** A page looked. After an idle stretch, refresh right away instead of on the timer. */
  viewed(): void {
    if (now() - this.lastView > this.idleAfter && !this.streams.size) {
      this.wantRefresh = true;
      this.wake();
    }
    this.lastView = now();
  }

  /** A tab is visible: the page keeps an events stream open only while its tab is visible. */
  visible(): boolean {
    return this.streams.size > 0;
  }

  /** An open events stream counts as a viewer. */
  watched(): boolean {
    return this.streams.size > 0 || now() - this.lastView < this.idleAfter;
  }

  async loop(): Promise<never> {
    let lastGit = 0;
    for (;;) {
      try {
        const t = now();
        if (this.git !== null && !this.watched() && !this.wantNetwork) {
          // nobody is looking: no fetches, no disk walks; viewed() wakes us
          await this.waitWake(30);
          continue;
        }
        if (this.wantRefresh) {
          this.wantRefresh = false;
          lastGit = 0;
        }
        // Network passes only while a tab is visible (an open events stream),
        // or when the refresh button or a returning tab asks for one.
        if (this.wantNetwork || (this.network && this.visible() && t - this.lastNet > this.networkEvery)) {
          this.wantNetwork = false;
          this.lastNet = t;
          await this.refreshGit(); // fast first paint before the slow network pass
          try {
            // Half the interval: lastNet is set when the pass starts, but a
            // cache's FETCH_HEAD is written when its turn in the pass ends,
            // which can be minutes later. A limit near the full interval would
            // skip such a cache every second pass. Half still skips a cache
            // that bin/status fetched a few minutes ago.
            const maxAge = this.refreshNow ? 0 : Math.floor(this.networkEvery / 2);
            this.refreshNow = false;
            await this.center.networkRefresh(null, 6, maxAge);
          } catch (e) { // keep serving the last good data
            this.center.net.errors = [`network refresh failed: ${errText(e)}`];
          }
          await this.refreshGit();
          lastGit = now();
          void this.center.maintainClones(); // in the background: gc on a large clone takes minutes
        } else if (t - lastGit > this.localEvery) {
          await this.refreshGit();
          lastGit = now();
        }
      } catch (e) {
        console.error(`dashboard: background pass failed: ${errText(e)}`);
      }
      await this.waitWake(2);
    }
  }

  async refreshGit(): Promise<void> {
    this.gitRunning = true;
    try {
      const g = await this.center.scanGit();
      this.git = g;
      this.gitPasses++;
      this.assembled = null;
    } finally {
      this.gitRunning = false;
    }
    void this.checkChanged();
  }

  async snapshot(): Promise<Obj | null> {
    if (this.git === null) return null;
    if (this.assembled && now() - this.assembled.at < 2) return this.assembled.snap;
    const snap = await this.center.assemble(this.git);
    snap.errors = [...this.startErrors, ...snap.errors];
    snap.scanning = this.gitRunning;
    snap.git_passes = this.gitPasses;
    snap.actions = this.log.slice(0, 20);
    this.assembled = { at: now(), snap };
    this.summarizer.consider((snap.harness_sessions ?? []).filter((s: Obj) => !s.archived));
    considerGroups(this.summarizer, snap);
    this.titler.consider(snap.sessions ?? []);
    return snap;
  }

  /** Bump the version and tell every events stream when the snapshot changed. */
  async checkChanged(): Promise<void> {
    if (this.checking || !this.streams.size) return;
    this.checking = true;
    try {
      const snap = await this.snapshot();
      if (!snap) return;
      const { assembled_at: _a, ...rest } = snap;
      const hash = crypto.createHash("sha256").update(JSON.stringify(rest)).digest("hex");
      if (hash !== this.lastHash) {
        this.lastHash = hash;
        this.version++;
        for (const res of this.streams) sendEvent(res, this.version);
      }
    } catch (e) {
      console.error(`dashboard: snapshot failed: ${errText(e)}`);
    } finally {
      this.checking = false;
    }
  }

  /**
   * The sessions that wait for the user, for the badge of a hidden page (web-src/src/lib/badge.ts),
   * which knows the ones that are read. Not a view: a hidden page asks for it all day, and
   * must not keep the background passes running. Null before the first scan.
   */
  async waiting(): Promise<{ id: string; last_at: string }[] | null> {
    if (!this.git) return null;
    const chats = this.center.chats(await this.center.sessions(this.git.worktrees, []));
    return chats.filter((c) => !c.archived && !c.snoozed_until && (c.state === "waiting" || c.state === "needs-you"))
      .map((c) => ({ id: c.id, last_at: c.last_at }));
  }

  /** Compare the sessions with the last check, and send what finished or needs the user to every notices stream. */
  async checkNotices(): Promise<void> {
    if (this.noticing || !this.noticeStreams.size || !this.git) return;
    this.noticing = true;
    try {
      if (now() - this.noticesAt > NOTICE_GAP_SECONDS) this.notices.reset();
      const rows = await this.center.sessions(this.git.worktrees, []);
      this.noticesAt = now();
      for (const row of this.notices.changed(rows)) {
        const n = noticeOf(this.center.root, row);
        if (n) for (const res of this.noticeStreams) res.write(`event: notice\ndata: ${JSON.stringify(n)}\n\n`);
      }
    } catch (e) {
      console.error(`dashboard: notice check failed: ${errText(e)}`);
    } finally {
      this.noticing = false;
    }
  }

  record(kind: string, target: string, ok: boolean, message: string): void {
    this.log.unshift({ at: iso(now()), kind, target, ok, message });
    this.log.length = Math.min(this.log.length, 50);
  }
}

/** What the Settings page shows (the summary command, how to run this server), and the Queue page's snooze choice. */
function settingsView(state: State): Obj {
  const root = state.center.root;
  const sum = readSettings(root).summarizer ?? {};
  const eff = summarizer.resolveCommand(root);
  const auto = summarizer.detected().find((k) => k.auto && k.found);
  const bin = path.join(root, "bin", "dashboard");
  return {
    summarizer: {
      enabled: sum.enabled !== false, source: eff.source,
      // The command to show: the saved one, else the default.
      command: typeof sum.command === "string" && sum.command.trim() ? sum.command.trim() : auto?.command ?? null,
      known: summarizer.detected(),
      last: state.summarizer.last,
    },
    queue: { snooze_rule: snoozeRule(root) },
    server: {
      root, port: state.port, pid: process.pid, started_at: iso(state.startedAt),
      url: `http://127.0.0.1:${state.port}/`,
      commands: [
        { label: "Start the server and open the page", command: `${bin} start` },
        { label: "Stop the server", command: `${bin} stop` },
        { label: "Show whether it runs", command: `${bin} status` },
        { label: "Show the server log", command: `${bin} logs` },
        { label: "Print goal and session status in the terminal", command: path.join(root, "bin", "status") },
      ],
    },
  };
}

/**
 * A chat session's items for the page: its own items, with the turns it ran in
 * a terminal (read from the harness transcript) put in at their time.
 */
function chatItems(root: string, meta: DispatchMeta): ChatItem[] {
  const own = readItems(root, meta.dispatch_id);
  const file = meta.transcript_path ?? (meta.session_id ? readRecord(root, meta.session_id)?.transcript_path : null);
  return withTerminalTurns(own, readTranscript(meta.agent, file));
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sendEvent(res: ServerResponse, version: number): void {
  res.write(`event: state\ndata: {"version": ${version}}\n\n`);
}

/** urllib.parse.unquote: percent-decoding that leaves bad sequences alone. */
function unquote(s: string): string {
  return s.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => Buffer.from(run.replace(/%/g, ""), "hex").toString("utf8"));
}

function securityHeaders(res: ServerResponse): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", CSP);
}

function send(res: ServerResponse, code: number, body: unknown, ctype = "application/json; charset=utf-8"): void {
  const data = Buffer.isBuffer(body) ? body
    : Buffer.from(typeof body === "string" ? body : asciiJson(JSON.stringify(body)));
  res.statusCode = code;
  res.setHeader("Content-Type", ctype);
  res.setHeader("Content-Length", String(data.length));
  securityHeaders(res);
  res.end(data);
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= limit) chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).subarray(0, limit)));
    req.on("error", reject);
    // a client that aborts mid-body never sends "end"; settle instead of waiting forever
    req.on("close", () => { if (!req.complete) reject(new Error("request aborted")); });
  });
}

/**
 * The dashboard server. `loadPage` starts the page server (Vite) once this
 * server listens; page requests wait for it. Set `state.port` to the bound
 * port before the first request: the Host and Origin checks use it.
 */
export function makeServer(state: State, token: string,
  loadPage: (server: http.Server) => Promise<PageServer>): http.Server {
  const tokenBuf = Buffer.from(token);
  let page: Promise<PageServer> | null = null;

  const guard = (req: IncomingMessage, res: ServerResponse): boolean => {
    const hosts = [`127.0.0.1:${state.port}`, `localhost:${state.port}`];
    if (!hosts.includes(req.headers.host ?? "")) {
      send(res, 403, { error: "unexpected Host header" });
      return false;
    }
    const origin = req.headers.origin;
    if (origin && !hosts.some((h) => origin === `http://${h}`)) {
      send(res, 403, { error: "unexpected Origin" });
      return false;
    }
    return true;
  };

  const index = async (req: IncomingMessage, res: ServerResponse) => {
    const html = await (await page!).html(req.url ?? "/");
    send(res, 200, html.replaceAll("__CC_TOKEN__", token), HTML);
  };

  const startStream = (res: ServerResponse) => res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": CSP,
    Connection: "keep-alive",
  });

  const notices = (req: IncomingMessage, res: ServerResponse) => {
    startStream(res);
    res.write(": open\n\n");
    state.noticeStreams.add(res);
    const close = () => void state.noticeStreams.delete(res);
    req.on("close", close);
    res.on("error", close);
    void state.checkNotices();
  };

  const events = (req: IncomingMessage, res: ServerResponse) => {
    startStream(res);
    state.viewed();
    state.streams.add(res);
    // A tab became visible (or opened): fetch now if the last pass is old.
    if (state.network && now() - state.lastNet > state.networkEvery) {
      state.wantNetwork = true;
      state.wake();
    }
    sendEvent(res, state.version);
    const close = () => {
      if (state.streams.delete(res)) state.lastView = now();
    };
    req.on("close", close);
    res.on("error", close);
    void state.checkChanged();
  };

  // Source modules and assets come from Vite; any other path is a page route.
  const pageFile = async (req: IncomingMessage, res: ServerResponse) => {
    const vite = await page!;
    await new Promise<void>((resolve, reject) => {
      res.on("close", () => resolve());
      vite.middlewares(req, res, (err) => (err ? reject(err) : resolve(index(req, res))));
    });
  };

  // A file the chat may read. Only a path outside its project needs the snapshot, which can take a full assemble.
  const readPath = async (project: string | null, id: string, rel: string): Promise<string | null> => {
    const root = state.center.root;
    return resolveProjectPath(root, project, rel, false)
      ?? resolveProjectPath(root, project, rel, false, sessionRoots(root, await state.snapshot(), id));
  };

  const doGet = async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? "/";
    const p = url.split("?")[0];
    const query = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
    if (p === "/" || p.startsWith("/view/")) return index(req, res);
    if (p === "/api/state") {
      state.viewed();
      const snap = await state.snapshot();
      if (snap === null) return send(res, 200, { loading: true, center: { name: state.center.name() } });
      return send(res, 200, snap);
    }
    if (p === "/api/waiting") return send(res, 200, { waiting: await state.waiting() });
    if (p === "/api/events") return events(req, res);
    if (p === "/api/notices") return notices(req, res);
    if (p === "/api/icons") return send(res, 200, readIndex(state.center.root));
    const icon = /^\/icons\/([^/]+)\/([^/]+)$/.exec(p);
    if (icon) {
      const f = iconFile(state.center.root, icon[1], icon[2]);
      if (!f) return send(res, 404, { error: "not found" });
      res.statusCode = 200;
      res.setHeader("Content-Type", "image/svg+xml");
      res.setHeader("Cache-Control", "max-age=300");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", ICON_CSP);
      return res.end(fs.readFileSync(f));
    }
    if (p === "/api/project/check" || p === "/api/clone/check") {
      const qs = new URLSearchParams(query);
      // ?stream=1: one JSON object per line as each step starts and ends,
      // {"step", "state", "detail"?}, then {"result"} or {"error"}. The page
      // shows the steps in its confirm dialog. Without it, one JSON answer.
      if (qs.get("stream") === "1") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
        const line = (o: unknown) => { res.write(asciiJson(JSON.stringify(o)) + "\n"); };
        const progress: actions.Progress = (step, st, detail) => line(detail ? { step, state: st, detail } : { step, state: st });
        try {
          const chk: Obj = p === "/api/project/check"
            ? await actions.projectCheck(state.center, qs.get("slug") ?? "", progress)
            : await actions.cloneCheck(state.center, qs.get("project") ?? "", qs.get("repo") ?? "", null, progress);
          delete chk._snap;
          line({ result: chk });
        } catch (e) {
          line({ error: (e as Error).message });
        }
        return res.end();
      }
      try {
        let chk: Obj;
        if (p === "/api/project/check") {
          chk = await actions.projectCheck(state.center, qs.get("slug") ?? "");
          delete chk._snap;
        } else {
          chk = await actions.cloneCheck(state.center, qs.get("project") ?? "", qs.get("repo") ?? "");
        }
        return send(res, 200, chk);
      } catch (e) {
        if (e instanceof ValueError) return send(res, 400, { error: e.message });
        throw e;
      }
    }
    if (p === "/api/settings") return send(res, 200, settingsView(state));
    if (p === "/api/project/new") return send(res, 200, newProject.formInfo(state.center));
    if (p === "/api/dispatch/log") {
      // The log of one dispatch. Read only: a stale lock is
      // reported, never repaired here.
      const params = new URLSearchParams(query);
      const root = state.center.root;
      const id = params.get("id") ?? "";
      try {
        dispatchDir(root, id);
      } catch {
        return send(res, 400, { error: "bad dispatch id" });
      }
      const meta = readMeta(root, id);
      if (!meta) return send(res, 404, { error: "no such dispatch" });
      const lock = lockState(root, id);
      return send(res, 200, {
        meta: { ...meta, isolated: isIsolated(root, id, meta) }, items: readItems(root, id),
        running: lock === "running", stale: lock === "stale",
      });
    }
    if (p === "/api/models") {
      // The models each harness offers, from the catalogs the harnesses keep on disk. Read only.
      return send(res, 200, harnessModels(os.homedir()));
    }
    if (p === "/api/session/image") {
      // A pasted image, for the previews and the conversation. The name is its hash: it never changes.
      const f = imageFile(imageDir(), new URLSearchParams(query).get("name") ?? "");
      if (!f) return send(res, 404, { error: "not found" });
      res.statusCode = 200;
      res.setHeader("Content-Type", f.type);
      securityHeaders(res);
      res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
      return res.end(fs.readFileSync(f.file));
    }
    if (p === "/api/session/upload") {
      // An attached file that is not an image: always a download, never shown as a page.
      const name = new URLSearchParams(query).get("name") ?? "";
      const f = uploadFile(imageDir(), name);
      if (!f) return send(res, 404, { error: "not found" });
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${path.basename(f).replace(/"/g, "_")}"`);
      securityHeaders(res);
      res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
      return res.end(fs.readFileSync(f));
    }
    if (p === "/api/session") {
      // One chat: its attached goals and the log of each of its sessions, oldest first. Read only.
      const id = new URLSearchParams(query).get("id") ?? "";
      if (!CHAT_ID.test(id)) return send(res, 400, { error: "bad session id" });
      const root = state.center.root;
      const found = loadChat(root, id);
      if (!found) return send(res, 404, { error: "no such session" });
      const { chat, views } = found;
      const sessions = views
        .sort((a, b) => (a.meta.created_at < b.meta.created_at ? -1 : a.meta.created_at > b.meta.created_at ? 1 : 0))
        .map((v) => ({ meta: v.meta, items: chatItems(root, v.meta), running: v.running, stale: v.stale, queue: readQueue(root, v.id),
          during: takesDuring(v.meta.agent) }));
      return send(res, 200, { chat, goals: attachedGoals(chat), sessions });
    }
    if (p === "/api/session/subagent" || p === "/api/session/subagents") {
      // A harness session's subagents (their records, each with the first line of its result), or one of them with its
      // full result text. Their state needs the session's row state.
      const q = new URLSearchParams(query);
      const harness = q.get("harness") ?? "";
      const snap = await state.snapshot();
      const row = ((snap?.harness_sessions ?? []) as Obj[]).find((s) => s.id === harness);
      const rowState = typeof row?.state === "string" ? row.state : null;
      if (p === "/api/session/subagents") return send(res, 200, { subagents: listSubagents(state.center.root, harness, rowState, firstLine) });
      const got = readSubagent(state.center.root, harness, q.get("id") ?? "", rowState);
      if (!got) return send(res, 404, { error: "no such subagent" });
      return send(res, 200, got);
    }
    if (p === "/api/session/find") {
      // Chat search: for each chat whose messages contain some of the words (w, repeated), which ones and an excerpt. Read only.
      const words = new URLSearchParams(query).getAll("w");
      return send(res, 200, { hits: findInChats(state.center.root, words) });
    }
    if (p === "/api/session/files" || p === "/api/session/search" || p === "/api/session/resolve" || p === "/api/session/diff") {
      // What a chat can open: files its sessions wrote, its project docs, a file search. Read only.
      const params = new URLSearchParams(query);
      const id = params.get("id") ?? "";
      if (!CHAT_ID.test(id)) return send(res, 400, { error: "bad session id" });
      const root = state.center.root;
      const chat = loadChat(root, id)?.chat;
      if (!chat) return send(res, 404, { error: "no such session" });
      const snap = await state.snapshot();
      const roots = sessionRoots(root, snap, id);
      if (p === "/api/session/resolve") {
        // A path an agent wrote in the chat: the file it names, or null (resolveChatPath).
        return send(res, 200, { path: resolveChatPath(root, chat, params.get("path") ?? "", roots) });
      }
      if (p === "/api/session/diff") {
        // One file's changes against its repo's last commit: "" for none, null outside git.
        const rel = params.get("path") ?? "";
        // null: not a file the chat may read, or not in git.
        const diff = fileDiff(root, chat.project, rel, roots);
        if (diff === null && !resolveProjectPath(root, chat.project, rel, false, roots)) return send(res, 400, { error: "not a file in this project" });
        return send(res, 200, { diff });
      }
      if (p === "/api/session/search") {
        return send(res, 200, { paths: searchFiles(root, chat, params.get("q") ?? "", roots) });
      }
      return send(res, 200, { groups: changedFiles(root, chat, snap), docs: projectDocs(root, chat) });
    }
    if (p === "/api/file") {
      // One text file of the chat's project, with the mtime that a later save must send back.
      const params = new URLSearchParams(query);
      const id = params.get("session") ?? "";
      if (!CHAT_ID.test(id)) return send(res, 400, { error: "bad session id" });
      const chat = loadChat(state.center.root, id)?.chat;
      if (!chat) return send(res, 404, { error: "no such session" });
      const rel = params.get("path") ?? "";
      const real = await readPath(chat.project, id, rel);
      if (!real) return send(res, 400, { error: "not a file in this project" });
      let buf: Buffer;
      let mtime: number;
      try {
        const fd = fs.openSync(real, "r");
        try {
          const st = fs.fstatSync(fd);
          if (st.size > FILE_MAX) return send(res, 413, { error: "file is larger than 1 MiB" });
          buf = fs.readFileSync(fd);
          mtime = st.mtimeMs;
        } finally {
          fs.closeSync(fd);
        }
      } catch {
        return send(res, 404, { error: "no such file" });
      }
      // Text in another encoding opens too (decodeText); the page opens it read only.
      const decoded = decodeText(buf);
      if (!decoded) return send(res, 415, { error: "not a text file" });
      return send(res, 200, { path: rel, text: decoded.text, encoding: decoded.encoding, mtime });
    }
    if (p === "/api/file/raw") {
      // One file of the chat's project as its bytes: an image shows in the page; any other file downloads.
      const params = new URLSearchParams(query);
      const id = params.get("session") ?? "";
      if (!CHAT_ID.test(id)) return send(res, 400, { error: "bad session id" });
      const chat = loadChat(state.center.root, id)?.chat;
      if (!chat) return send(res, 404, { error: "no such session" });
      const rel = params.get("path") ?? "";
      const real = await readPath(chat.project, id, rel);
      if (!real) return send(res, 400, { error: "not a file in this project" });
      let st: fs.Stats;
      try {
        st = fs.statSync(real);
      } catch {
        return send(res, 404, { error: "no such file" });
      }
      if (st.size > RAW_MAX) return send(res, 413, { error: "file is larger than 50 MiB" });
      const type = imageType(real);
      res.statusCode = 200;
      res.setHeader("Content-Type", type ?? "application/octet-stream");
      res.setHeader("Content-Length", String(st.size));
      const name = path.basename(real);
      // filename: an ASCII stand-in (a header takes no other characters); filename*: the real name.
      res.setHeader("Content-Disposition", `${type ? "inline" : "attachment"}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
      securityHeaders(res);
      // Opened alone, an SVG is a document at this origin: sandbox it, with no script and no outside loads.
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
      return void fs.createReadStream(real).on("error", () => res.destroy()).pipe(res);
    }
    if (p === "/api/goal/file") {
      const q: Record<string, string> = {};
      for (const part of query.split("&")) {
        const i = part.indexOf("=");
        if (i >= 0) q[part.slice(0, i)] = part.slice(i + 1);
      }
      const tid = unquote(q.id ?? "");
      const m = GOAL_ID.exec(tid);
      if (!m) return send(res, 400, { error: "bad goal id" });
      const f = path.join(state.center.root, "projects", m[1], "goals", `${m[2]}.md`);
      if (!isFile(f)) return send(res, 404, { error: "no such goal file" });
      return send(res, 200, { id: tid, text: fs.readFileSync(f, "utf8") });
    }
    if (p.startsWith("/api/")) return send(res, 404, { error: "not found" });
    return pageFile(req, res);
  };

  const doPost = async (req: IncomingMessage, res: ServerResponse) => {
    const given = Buffer.from(String(req.headers["x-cc-token"] ?? ""));
    if (given.length !== tokenBuf.length || !crypto.timingSafeEqual(given, tokenBuf)) {
      return send(res, 403, { error: "missing or wrong token; reload the page" });
    }
    let body: any;
    const cl = req.headers["content-length"];
    if (cl !== undefined && !/^\s*[+-]?\d+\s*$/.test(cl)) return send(res, 400, { error: "body is not JSON" });
    const n = cl === undefined ? 0 : parseInt(cl, 10);
    const limit = req.url === "/api/file/save" ? SAVE_BODY_MAX : req.url === "/api/session/image" || req.url === "/api/session/upload" ? IMAGE_BODY_MAX : 65536;
    if (!(n >= 0 && n < limit)) return send(res, 400, { error: "bad Content-Length" });
    try {
      const raw = n ? await readBody(req, n) : Buffer.alloc(0);
      body = JSON.parse(raw.length ? new TextDecoder("utf-8", { fatal: true }).decode(raw) : "{}");
    } catch {
      return send(res, 400, { error: "body is not JSON" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return send(res, 400, { error: "body must be a JSON object" });
    }
    const p = req.url ?? "";
    const str = (k: string) => (k in body ? pyStr(body[k]) : "");
    // The message with its images and files named at the end (chat-images.ts), or an error.
    // A project file must be a file of `project` (the chat's project) or in `roots` (sessionRoots).
    const messageWithImages = (project: string | null, roots: string[] = []): { message: string } | { error: string } => {
      const images = body.images === undefined ? [] : body.images;
      const files = body.files === undefined ? [] : body.files;
      if (!Array.isArray(images) || images.some((i: any) => !i || typeof i !== "object" || typeof i.name !== "string" || typeof i.n !== "number")) {
        return { error: "bad images" };
      }
      if (!Array.isArray(files) || files.some((f: any) => !f || typeof f !== "object" || typeof f.n !== "number"
        || (typeof f.name === "string") === (typeof f.path === "string"))) {
        return { error: "bad files" };
      }
      const refs: FileRef[] = files.map((f: any) => (typeof f.name === "string" ? { n: f.n, name: f.name } : { n: f.n, path: f.path }));
      try {
        return { message: withAttachments(imageDir(), str("message"), images, refs,
          (rel) => resolveProjectPath(state.center.root, project, rel, false, roots)) };
      } catch (e) {
        if (e instanceof ValueError) return { error: e.message };
        throw e;
      }
    };
    if (p.startsWith("/api/login/")) {
      // Sign in to an agent CLI (login.ts). Reads are POSTs too, so that the
      // link and one-time code need the page's token. Nothing here is recorded.
      const step = p.slice("/api/login/".length);
      if (step === "status") return send(res, 200, { agents: await loginStatuses() });
      const agent = str("agent");
      if (!Object.hasOwn(HARNESSES, agent)) return send(res, 400, { error: "unknown agent" });
      if (step === "read") return send(res, 200, readLogin(agent));
      if (step === "start") return send(res, 200, startLogin(agent));
      if (step === "cancel") return send(res, 200, cancelLogin(agent));
      if (step === "code") {
        const code = str("code").trim();
        if (!HARNESSES[agent].login.takesCode) return send(res, 400, { error: `${agent} does not take a code` });
        if (!LOGIN_CODE.test(code)) return send(res, 400, { error: "the code must be one word" });
        const view = sendLoginCode(agent, code);
        return view ? send(res, 200, view) : send(res, 409, { error: "No sign-in is running. Start again." });
      }
      return send(res, 404, { error: "not found" });
    }
    if (p === "/api/refresh") {
      state.wantNetwork = state.network || truthy(body.network);
      state.refreshNow = state.wantNetwork;
      state.wake();
      return send(res, 202, { ok: true });
    }
    if (p === "/api/settings/summarizer") {
      // {command: string} sets it, {command: null} returns to the default, {enabled} turns summaries on or off.
      const change: { command?: string | null; enabled?: boolean } = {};
      if ("command" in body) {
        if (body.command !== null && typeof body.command !== "string") return send(res, 400, { error: "command must be a string or null" });
        if (typeof body.command === "string" && body.command.length > 2000) return send(res, 400, { error: "command is too long" });
        change.command = body.command;
      }
      if ("enabled" in body) {
        if (typeof body.enabled !== "boolean") return send(res, 400, { error: "enabled must be true or false" });
        change.enabled = body.enabled;
      }
      if (!Object.keys(change).length) return send(res, 400, { error: "nothing to change" });
      summarizer.setSummarizer(state.center.root, change);
      state.record("settings", "summarizer", true, "changed the session summary settings");
      state.assembled = null;
      void state.checkChanged();
      return send(res, 200, { ok: true, settings: settingsView(state) });
    }
    if (p === "/api/settings/queue") {
      if (!setSnoozeRule(state.center.root, body.snooze_rule)) return send(res, 400, { error: "bad snooze_rule" });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/summarizer/test") {
      // Run a command (the given one, or the one in effect) on sample messages.
      const cmd = typeof body.command === "string" && body.command.trim() ? body.command.trim()
        : summarizer.resolveCommand(state.center.root).command;
      if (!cmd) return send(res, 400, { error: "no summary command is set" });
      const r = await summarizer.runSummarizer(cmd, summarizer.SAMPLE_CONTEXT);
      return send(res, 200, { ...r, command: cmd, output: r.output.slice(0, 4000) });
    }
    const act = async (kind: string, target: string, fn: () => Promise<string> | string, dropWt: string | null = null) => {
      let msg: string;
      try {
        msg = await fn();
      } catch (e: any) {
        state.record(kind, target, false, errText(e));
        if (e instanceof actions.Refused) {
          return send(res, 409, { error: e.message, blockers: e.blockers, ignored: e.ignored });
        }
        return send(res, e instanceof ValueError ? 409 : 500, { error: errText(e) });
      }
      state.record(kind, target, true, msg);
      if (state.git && dropWt) state.git = { ...state.git, worktrees: state.git.worktrees.filter((w) => w.id !== dropWt) };
      state.assembled = null;
      state.wake();
      void state.checkChanged();
      return send(res, 200, { ok: true, message: msg });
    };

    // The dispatch POSTs run `bin/acc dispatch` (no shell). A message goes after `--`, so
    // that one starting with "-" is still a message.
    // `prefix` is the acc command: "dispatch" or "session". `badCode` is the HTTP status of exit 2
    // (the CLI refused the request): 409 for a busy dispatch, 400 for a bad chat argument.
    // `onError` adds fields to an error answer (the chat id of a chat whose first send failed).
    // Page actions are the user's. The server may have started inside an agent's turn,
    // so drop the variables that make acc record that agent as the actor.
    // Run the acc of this server's own checkout against the served center. The center's
    // bin/acc can run other code (another branch), and the two must agree on arguments.
    const { ACC_AGENT: _a, ACC_SESSION: _s, ACC_CHAT: _c, ACC_GOAL: _t, ...rest } = process.env;
    const pageEnv = { ...rest, ACC_CENTER_ROOT: state.center.root };
    // input goes to the command's stdin. Text the user wrote goes that way, with "-" in
    // its place in args, never on the command line: some endpoint security tools
    // kill a node process whose command line holds a long text (acc.ts argText).
    const accCmd = (prefix: string, badCode: number, kind: string, target: string, args: string[],
      answer: (out: string) => object, onExit1?: object, onError: object = {}, input = "") => {
      const bin = ACC_BIN;
      return new Promise<void>((resolve) => {
        const child = execFile(bin, [prefix, ...args], { timeout: 15000, encoding: "utf8", env: pageEnv }, (err, stdout, stderr) => {
          const line = String(stderr).trim().split("\n").filter(Boolean).pop() ?? "";
          if (err && (err as any).code === 1 && onExit1) {
            // an expected race: the turn ended just before the request
            state.record(kind, target, true, `${kind} ${target}: no turn was running`);
            send(res, 200, onExit1);
          } else if (err) {
            const code = (err as any).code;
            const signal = (err as any).signal as string | null;
            // A killed command prints nothing; say so instead of repeating its command line.
            const msg = line || (signal ? `acc ${prefix} was stopped by ${signal}` : errText(err));
            state.record(kind, target, false, msg);
            send(res, code === 2 ? badCode : 500, { error: msg, ...onError });
          } else {
            state.record(kind, target, true, `${kind} ${target}`);
            state.assembled = null;
            state.wake();
            void state.checkChanged();
            send(res, 200, answer(String(stdout).trim()));
          }
          resolve();
        });
        child.stdin?.on("error", () => {});
        child.stdin?.end(input);
      });
    };
    const acc = (kind: string, target: string, args: string[], answer: (out: string) => object, onExit1?: object, input = "") =>
      accCmd("dispatch", 409, kind, target, args, answer, onExit1, {}, input);
    const dispatchId = (): string | null => {
      const id = str("id");
      try {
        dispatchDir(state.center.root, id);
        return id;
      } catch {
        return null;
      }
    };
    if (p === "/api/dispatch/send") {
      const id = dispatchId();
      if (!id) return send(res, 400, { error: "bad dispatch id" });
      const message = str("message");
      if (!message.trim()) return send(res, 400, { error: "message is required" });
      const model = str("model");
      if (model.startsWith("-")) return send(res, 400, { error: "bad model" });
      return acc("dispatch-send", id, ["--id", id, ...(model ? ["--model", model] : []), "--", "-"], () => ({ id }), undefined, message);
    }
    // Chats. Ids and strings that become arguments are checked here; the CLI checks the rest.
    const chatId = (): string | null => {
      const id = str("id");
      return CHAT_ID.test(id) ? id : null;
    };
    if (p === "/api/session/image") {
      // A pasted image: store it and return its name. Only the page's own token gets here.
      const data = str("data");
      if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return send(res, 400, { error: "the image is not base64" });
      try {
        return send(res, 200, { name: saveImage(imageDir(), Buffer.from(data, "base64")) });
      } catch (e) {
        if (e instanceof ValueError) return send(res, 400, { error: e.message });
        throw e;
      }
    }
    if (p === "/api/session/upload") {
      // An attached file of any type: an image goes in with the pasted images. Returns its kind and name.
      const data = str("data");
      if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return send(res, 400, { error: "the file is not base64" });
      try {
        return send(res, 200, saveUpload(imageDir(), Buffer.from(data, "base64"), str("filename")));
      } catch (e) {
        if (e instanceof ValueError) return send(res, 400, { error: e.message });
        throw e;
      }
    }
    if (p === "/api/session/new") {
      const project = str("project");
      const agent = str("agent");
      const model = str("model");
      const message = str("message");
      const goals = body.goals === undefined ? [] : body.goals;
      if (!project || project.startsWith("-")) return send(res, 400, { error: "project is required" });
      if (!Array.isArray(goals) || goals.some((t) => typeof t !== "string" || !t || t.startsWith("-"))) {
        return send(res, 400, { error: "bad goal" });
      }
      if (!agent || agent.startsWith("-") || model.startsWith("-")) return send(res, 400, { error: "bad agent or model" });
      if (!message.trim()) return send(res, 400, { error: "message is required" });
      // follows: the session this one follows up on; its agent gets that session's logs.
      const follows = str("follows");
      if (follows && !CHAT_ID.test(follows)) return send(res, 400, { error: "bad session id" });
      const full = messageWithImages(project);
      if ("error" in full) return send(res, 400, { error: full.error });
      const created = await new Promise<{ id: string } | { code: number; error: string }>((resolve) => {
        const bin = ACC_BIN;
        execFile(bin, ["session", "new", project, ...goals.flatMap((t: string) => ["--goal", t]), ...(follows ? ["--follows", follows] : [])],
          { timeout: 15000, encoding: "utf8", env: pageEnv }, (err, stdout, stderr) => {
            if (!err) return resolve({ id: String(stdout).trim() });
            const line = String(stderr).trim().split("\n").filter(Boolean).pop() ?? "";
            resolve({ code: (err as any).code === 2 ? 400 : 500, error: line || errText(err) });
          });
      });
      if ("error" in created) {
        state.record("session-new", project, false, created.error);
        return send(res, created.code, { error: created.error });
      }
      // The chat now exists. When the send fails the chat stays: the error names it, so the
      // page can open it and the user can send again.
      const id = created.id;
      return accCmd("session", 409, "session-new", id,
        ["send", id, "--agent", agent, ...(model ? ["--model", model] : []), "--", "-"], () => ({ id }), undefined, { id }, full.message);
    }
    if (p === "/api/session/send") {
      const id = chatId();
      if (!id) return send(res, 400, { error: "bad session id" });
      const agent = str("agent");
      const model = str("model");
      const message = str("message");
      if (!agent || agent.startsWith("-") || model.startsWith("-")) return send(res, 400, { error: "bad agent or model" });
      if (!message.trim()) return send(res, 400, { error: "message is required" });
      const chat = loadChat(state.center.root, id)?.chat;
      if (!chat) return send(res, 404, { error: "no such session" });
      const attached = Array.isArray(body.files) && body.files.some((f: any) => typeof f?.path === "string" && !resolveProjectPath(state.center.root, chat.project, f.path, false));
      const full = messageWithImages(chat.project, attached ? sessionRoots(state.center.root, await state.snapshot(), id) : []);
      if ("error" in full) return send(res, 400, { error: full.error });
      return accCmd("session", 409, "session-send", id,
        ["send", id, "--agent", agent, ...(model ? ["--model", model] : []), "--", "-"], () => ({ id }), undefined, {}, full.message);
    }
    if (p === "/api/session/takeover") {
      // Take over here: stop the terminal process of the chat's session (terminal.ts), so the chat can send.
      const id = chatId();
      if (!id) return send(res, 400, { error: "bad session id" });
      const chat = storeChat(state.center.root, id);
      if (!chat) return send(res, 404, { error: "no such session" });
      const held = chatTerminal(state.center.root, chat.chat_id);
      const r = await takeOver(state.center.root, chat.chat_id);
      // From now on the chat has the session's state, not the terminal's last record.
      if (r.ok && held) updateMeta(state.center.root, held.meta.dispatch_id, (m) => ({ ...m, taken_at: iso(now())! }));
      state.record("session-takeover", id, r.ok, r.ok ? `session-takeover ${id}: stopped pid ${r.pid}` : r.error);
      state.assembled = null;
      state.wake();
      void state.checkChanged();
      return r.ok ? send(res, 200, { ok: true }) : send(res, r.code, { error: r.error });
    }
    if (p === "/api/session/attach" || p === "/api/session/detach") {
      const id = chatId();
      if (!id) return send(res, 400, { error: "bad session id" });
      const goal = str("goal");
      if (!goal || goal.startsWith("-")) return send(res, 400, { error: "goal is required" });
      const verb = p === "/api/session/attach" ? "attach" : "detach";
      return accCmd("session", 400, `session-${verb}`, id, [verb, id, goal], () => ({ ok: true }));
    }
    if (p === "/api/session/rename") {
      const id = chatId();
      if (!id) return send(res, 400, { error: "bad session id" });
      // auto: true goes back to the automatic title ("Use automatic title"); else title is the new title.
      if (body.auto === true) return accCmd("session", 400, "session-rename", id, ["rename", id, "--auto"], () => ({ ok: true }));
      const title = str("title").trim();
      if (!title) return send(res, 400, { error: "title is required" });
      return accCmd("session", 400, "session-rename", id, ["rename", id, "--", "-"], () => ({ ok: true }), undefined, {}, title);
    }
    if (p === "/api/session/archive") {
      // ids: the chats, one or many. archived: true archives them, false brings them back.
      const ids: unknown = body.ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some((x) => typeof x !== "string" || !CHAT_ID.test(x))) {
        return send(res, 400, { error: "bad session ids" });
      }
      if (typeof body.archived !== "boolean") return send(res, 400, { error: "archived must be true or false" });
      return accCmd("session", 404, "session-archive", ids.length === 1 ? ids[0] : `${ids.length} sessions`,
        [body.archived ? "archive" : "unarchive", ...ids], () => ({ ok: true }));
    }
    if (p === "/api/session/snooze") {
      // ids: the chats, one or many. until: the end of the snooze; null unsnoozes.
      const ids: unknown = body.ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some((x) => typeof x !== "string" || !CHAT_ID.test(x))) {
        return send(res, 400, { error: "bad session ids" });
      }
      const until: unknown = body.until;
      if (until !== null && (typeof until !== "string" || snoozeTime(until, now()) === null)) {
        return send(res, 400, { error: `until must be null or a time in the next ${SNOOZE_MAX_DAYS} days` });
      }
      return accCmd("session", 404, "session-snooze", ids.length === 1 ? ids[0] : `${ids.length} sessions`,
        until === null ? ["unsnooze", ...ids] : ["snooze", "--until", until, ...ids], () => ({ ok: true }));
    }
    if (p === "/api/session/delete") {
      const id = chatId();
      if (!id) return send(res, 400, { error: "bad session id" });
      // Exit 2: a turn runs in the chat, or the chat is gone.
      return accCmd("session", 409, "session-delete", id, ["rm", id], () => ({ ok: true }));
    }
    if (p === "/api/file/save") {
      const id = str("session");
      if (!CHAT_ID.test(id)) return send(res, 400, { error: "bad session id" });
      const root = state.center.root;
      const chat = loadChat(root, id)?.chat;
      if (!chat) return send(res, 404, { error: "no such session" });
      if (typeof body.path !== "string" || typeof body.text !== "string" || typeof body.mtime !== "number") {
        return send(res, 400, { error: "path, text, and mtime are required" });
      }
      if (Buffer.byteLength(body.text) > FILE_MAX) return send(res, 413, { error: "text is larger than 1 MiB" });
      const real = resolveProjectPath(root, chat.project, body.path, true);
      if (!real) return send(res, 403, { error: "this file cannot be saved" });
      // Saving writes UTF-8: a file in another encoding would change under the user (decodeText).
      if (decodeText(fs.readFileSync(real))?.encoding !== "utf-8") return send(res, 415, { error: "only UTF-8 text files can be saved" });
      const stale = () => fs.statSync(real).mtimeMs !== body.mtime;
      const tmp = path.join(path.dirname(real), `.${path.basename(real)}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
      try {
        if (stale()) return send(res, 409, { error: "This file changed since you opened it" });
        fs.writeFileSync(tmp, body.text, { mode: fs.statSync(real).mode & 0o7777 });
        fs.chmodSync(tmp, fs.statSync(real).mode & 0o7777);
        if (stale()) {
          fs.rmSync(tmp, { force: true });
          return send(res, 409, { error: "This file changed since you opened it" });
        }
        fs.renameSync(tmp, real);
      } catch (e) {
        fs.rmSync(tmp, { force: true });
        state.record("file-save", body.path, false, errText(e));
        return send(res, 500, { error: errText(e) });
      }
      state.record("file-save", body.path, true, "saved a file");
      return send(res, 200, { mtime: fs.statSync(real).mtimeMs });
    }
    if (p === "/api/dispatch/isolate") {
      const id = dispatchId();
      if (!id) return send(res, 400, { error: "bad dispatch id" });
      if (typeof body.isolated !== "boolean") return send(res, 400, { error: "isolated must be true or false" });
      return acc("dispatch-isolate", id, ["--isolate", id, body.isolated ? "on" : "off"], () => ({ ok: true }));
    }
    if (p === "/api/dispatch/unqueue" || p === "/api/dispatch/queue") {
      // Remove one message before the agent has it, or make it wait for the next turn. Under the dispatch guard (dispatch.ts).
      const id = dispatchId();
      if (!id) return send(res, 400, { error: "bad dispatch id" });
      const qid = str("qid");
      if (!/^[0-9a-f-]{36}$/.test(qid)) return send(res, 400, { error: "bad queued message id" });
      const back = await takeBack(state.center.root, id, qid);
      if (back === null) return send(res, 409, { error: "The agent did not answer in time. Try again." });
      if (!back || (p === "/api/dispatch/unqueue" && !dequeue(state.center.root, id, qid))) {
        return send(res, 409, { error: "The agent already has that message." });
      }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/dispatch/stop") {
      const id = dispatchId();
      if (!id) return send(res, 400, { error: "bad dispatch id" });
      return acc("dispatch-stop", id, ["--stop", id], () => ({ ok: true }), { ok: true, running: false });
    }

    const ign: string[] | null = Array.isArray(body.ignored) ? body.ignored : null;
    if (p === "/api/worktree/remove") {
      const wid = str("id");
      return act("remove", wid, () => actions.removeWorktree(state.center, wid, ign), wid);
    }
    if (p === "/api/clone/remove") {
      const pj = str("project");
      const rp = str("repo");
      return act("remove-clone", `${pj}/${rp}`, () => actions.removeClone(state.center, pj, rp, ign));
    }
    if (p === "/api/project/archive") {
      const pj = str("slug");
      return act("archive", pj, () => actions.archiveProject(state.center, pj, ign));
    }
    if (p === "/api/project/create") {
      // Check the form first and answer 400 with a message for it. Then one
      // JSON object per line, as for the checks: each step, then {"result"}.
      try {
        newProject.validate(state.center, body);
      } catch (e) {
        if (e instanceof ValueError) return send(res, 400, { error: e.message });
        throw e;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      const line = (o: unknown) => { res.write(asciiJson(JSON.stringify(o)) + "\n"); };
      try {
        const r = await newProject.createProject(state.center, body,
          (step, st, detail) => line(detail ? { step, state: st, detail } : { step, state: st }));
        state.record("create-project", r.slug, true, `created project ${r.slug}`);
        line({ result: r });
      } catch (e) {
        state.record("create-project", String(body.slug ?? ""), false, errText(e));
        line({ error: errText(e) });
      }
      state.assembled = null;
      state.wake();
      void state.checkChanged();
      return res.end();
    }
    if (p === "/api/goal/create") {
      // As /api/project/create: 400 with a message for a refused form, then one
      // JSON object per line for each step, then {"result"} or {"error"}.
      try {
        newGoal.validate(state.center, body);
      } catch (e) {
        if (e instanceof ValueError) return send(res, 400, { error: e.message });
        throw e;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      const line = (o: unknown) => { res.write(asciiJson(JSON.stringify(o)) + "\n"); };
      try {
        const r = await newGoal.createGoal(state.center, body,
          (step, st, detail) => line(detail ? { step, state: st, detail } : { step, state: st }));
        state.record("create-goal", r.id, true, `created goal ${r.id}`);
        line({ result: r });
      } catch (e) {
        state.record("create-goal", `${String(body.project ?? "")}/${String(body.slug ?? "")}`, false, errText(e));
        line({ error: errText(e) });
      }
      state.assembled = null;
      state.wake();
      void state.checkChanged();
      return res.end();
    }
    if (p === "/api/project/appearance") {
      const pj = str("slug");
      const icon = str("icon");
      const color = str("color");
      return act("project-appearance", pj, () => actions.setProjectAppearance(state.center, pj, icon, color));
    }
    if (p === "/api/center/appearance") {
      const icon = str("icon");
      const color = str("color");
      return act("center-appearance", "center", () => actions.setCenterAppearance(state.center, icon, color));
    }
    if (p === "/api/project/status") {
      const pj = str("slug");
      const st = str("status");
      return act("project-status", pj, () => actions.setProjectStatus(state.center, pj, st));
    }
    if (p === "/api/goal/status") {
      const tid = str("id");
      const status = str("status");
      const m = GOAL_ID.exec(tid);
      if (!m) return send(res, 400, { error: "bad goal id" });
      const f = path.join(state.center.root, "projects", m[1], "goals", `${m[2]}.md`);
      if (!isFile(f)) return send(res, 404, { error: "no such goal file" });
      try {
        actions.setGoalStatus(f, status, truthy(body.restore));
      } catch (e) {
        if (e instanceof ValueError) return send(res, 400, { error: e.message });
        throw e;
      }
      const msg = `set ${tid} to ${status}`;
      state.record("status", tid, true, msg);
      state.assembled = null;
      void state.checkChanged();
      return send(res, 200, { ok: true, message: msg });
    }
    return send(res, 404, { error: "not found" });
  };

  const server = http.createServer((req, res) => {
    const handle = async () => {
      if (req.method !== "GET" && req.method !== "POST") {
        return send(res, 501, { error: "unsupported method" });
      }
      if (!guard(req, res)) return;
      return req.method === "GET" ? doGet(req, res) : doPost(req, res);
    };
    handle().catch((e) => {
      console.error(`dashboard: ${req.method} ${req.url} failed: ${e instanceof Error ? e.stack : String(e)}`);
      if (!res.headersSent) send(res, 500, { error: errText(e) });
      else res.end();
    });
  });

  server.on("listening", () => {
    page = loadPage(server);
    page.catch((e) => console.error(`dashboard: the page server failed to start: ${errText(e)}`));
  });

  setInterval(() => {
    for (const res of [...state.streams, ...state.noticeStreams]) res.write(": ping\n\n");
  }, PING_MS).unref();
  setInterval(() => void state.checkChanged(), CHANGE_CHECK_MS).unref();
  setInterval(() => void state.checkNotices(), NOTICE_CHECK_MS).unref();
  return server;
}

