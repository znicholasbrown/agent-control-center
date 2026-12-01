// Control-center dashboard: a loopback web page over the scanner.
//
// One process. A background loop keeps two caches warm:
//   - the git pass (worktrees, merge state), every --local-every seconds
//   - the network pass (git fetch, GitHub PRs and releases), every --network-every
// Every page request re-reads handoffs and sessions, which is cheap, so a
// status change or a new session shows within a few seconds.
//
// Security: binds 127.0.0.1 only; rejects requests whose Host or Origin is
// not this server; every POST needs the per-process token that is written
// into the page. No sign-in, because only this machine can connect.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Obj } from "./util.ts";
import type { GitScan } from "./scan.ts";
import { Center } from "./scan.ts";
import * as actions from "./actions.ts";
import { ValueError, asciiJson, isFile, iso, now, pyStr, realpath, truthy } from "./util.ts";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8",
};
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:;"
  + " frame-ancestors 'none'";
const TASK_ID = /^([a-z0-9][a-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const PING_MS = 20_000;
const CHANGE_CHECK_MS = 2_000;

export class State {
  center: Center;
  localEvery: number;
  networkEvery: number;
  network: boolean;
  git: GitScan | null = null;
  gitRunning = false;
  wantNetwork: boolean;
  wantRefresh = false;
  assembled: { at: number; snap: Obj } | null = null;
  log: Obj[] = [];           // recent actions, newest first
  lastView = 0;              // last /api/state request or events stream close
  idleAfter = 900;           // stop background passes when no page has looked for this long
  gitPasses = 0;
  streams = new Set<ServerResponse>();
  version = 0;               // bumps when the snapshot changes; sent on /api/events
  private lastHash: string | null = null;
  private checking = false;
  private wakeSet = false;
  private wakeResolve: (() => void) | null = null;

  constructor(root: string, localEvery: number, networkEvery: number, network: boolean) {
    this.center = new Center(root);
    this.localEvery = localEvery;
    this.networkEvery = networkEvery;
    this.network = network;
    this.wantNetwork = network;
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

  /** An open events stream counts as a viewer. */
  watched(): boolean {
    return this.streams.size > 0 || now() - this.lastView < this.idleAfter;
  }

  async loop(): Promise<never> {
    let lastGit = 0;
    let lastNet = 0;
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
          if (t - lastNet > this.networkEvery) this.wantNetwork = this.network;
        }
        if (this.wantNetwork || (this.network && t - lastNet > this.networkEvery)) {
          this.wantNetwork = false;
          lastNet = t;
          await this.refreshGit(); // fast first paint before the slow network pass
          try {
            await this.center.networkRefresh();
          } catch (e) { // keep serving the last good data
            this.center.net.errors = [`network refresh failed: ${errText(e)}`];
          }
          await this.refreshGit();
          lastGit = now();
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
    snap.scanning = this.gitRunning;
    snap.git_passes = this.gitPasses;
    snap.actions = this.log.slice(0, 20);
    this.assembled = { at: now(), snap };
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

  record(kind: string, target: string, ok: boolean, message: string): void {
    this.log.unshift({ at: iso(now()), kind, target, ok, message });
    this.log.length = Math.min(this.log.length, 50);
  }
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

export function makeServer(state: State, port: number, token: string): http.Server {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  const tokenBuf = Buffer.from(token);

  const guard = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (!hosts.has(req.headers.host ?? "")) {
      send(res, 403, { error: "unexpected Host header" });
      return false;
    }
    const origin = req.headers.origin;
    if (origin && !origins.has(origin)) {
      send(res, 403, { error: "unexpected Origin" });
      return false;
    }
    return true;
  };

  const index = (res: ServerResponse) => {
    let html: string;
    try {
      html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
    } catch {
      return send(res, 404, { error: "not found" });
    }
    send(res, 200, html.replaceAll("__CC_TOKEN__", token), TYPES[".html"]);
  };

  const events = (req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": CSP,
      Connection: "keep-alive",
    });
    state.viewed();
    state.streams.add(res);
    sendEvent(res, state.version);
    const close = () => {
      if (state.streams.delete(res)) state.lastView = now();
    };
    req.on("close", close);
    res.on("error", close);
    void state.checkChanged();
  };

  const staticFile = (res: ServerResponse, urlPath: string) => {
    let rel: string;
    try {
      rel = decodeURIComponent(urlPath).replace(/^\/+/, "");
    } catch {
      return send(res, 404, { error: "not found" });
    }
    const root = realpath(WEB);
    const f = realpath(path.join(root, rel));
    if (rel.includes("\0") || (f !== root && !f.startsWith(root + path.sep))) return send(res, 404, { error: "not found" });
    if (!isFile(f)) return index(res); // single-page app routes
    if (f === path.join(root, "index.html")) return index(res);
    send(res, 200, fs.readFileSync(f), TYPES[path.extname(f).toLowerCase()] ?? "application/octet-stream");
  };

  const doGet = async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? "/";
    const p = url.split("?")[0];
    const query = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
    if (p === "/" || p.startsWith("/view/")) return index(res);
    if (p === "/api/state") {
      state.viewed();
      const snap = await state.snapshot();
      if (snap === null) return send(res, 200, { loading: true, center: { name: state.center.name() } });
      return send(res, 200, snap);
    }
    if (p === "/api/events") return events(req, res);
    if (p === "/api/project/check" || p === "/api/clone/check") {
      const qs = new URLSearchParams(query);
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
    if (p === "/api/handoff") {
      const q: Record<string, string> = {};
      for (const part of query.split("&")) {
        const i = part.indexOf("=");
        if (i >= 0) q[part.slice(0, i)] = part.slice(i + 1);
      }
      const tid = unquote(q.id ?? "");
      const m = TASK_ID.exec(tid);
      if (!m) return send(res, 400, { error: "bad task id" });
      const f = path.join(state.center.root, "projects", m[1], "handoffs", `${m[2]}.md`);
      if (!isFile(f)) return send(res, 404, { error: "no such handoff" });
      return send(res, 200, { id: tid, text: fs.readFileSync(f, "utf8") });
    }
    if (p.startsWith("/api/")) return send(res, 404, { error: "not found" });
    return staticFile(res, p);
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
    if (!(n >= 0 && n < 65536)) return send(res, 400, { error: "bad Content-Length" });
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
    if (p === "/api/refresh") {
      state.wantNetwork = state.network || truthy(body.network);
      state.wake();
      return send(res, 202, { ok: true });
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
    if (p === "/api/project/status") {
      const pj = str("slug");
      const st = str("status");
      return act("project-status", pj, () => actions.setProjectStatus(state.center, pj, st));
    }
    if (p === "/api/task/status") {
      const tid = str("id");
      const status = str("status");
      const m = TASK_ID.exec(tid);
      if (!m) return send(res, 400, { error: "bad task id" });
      const f = path.join(state.center.root, "projects", m[1], "handoffs", `${m[2]}.md`);
      if (!isFile(f)) return send(res, 404, { error: "no such handoff" });
      try {
        actions.setTaskStatus(f, status, truthy(body.restore));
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

  setInterval(() => {
    for (const res of state.streams) res.write(": ping\n\n");
  }, PING_MS).unref();
  setInterval(() => void state.checkChanged(), CHANGE_CHECK_MS).unref();
  return server;
}

