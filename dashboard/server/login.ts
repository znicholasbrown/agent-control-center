// Sign in to an agent CLI from the status page. The CLI's own login command
// runs as a child of this server, and the page shows what it prints: a link,
// and for Codex a one-time code. The CLI stores the credentials; this module
// never reads them. The link and codes stay in memory: do not log them.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { HARNESSES } from "./harness.ts";
import { iso, now } from "./util.ts";

/** What the page shows of one CLI's login. state "none": no login since the server started, or it was canceled. */
export interface LoginView {
  agent: string;
  state: "none" | "running" | "done" | "failed";
  url: string | null;
  /** The one-time code to enter on the sign-in page (Codex). */
  code: string | null;
  /** The CLI accepts a code from the sign-in page (Claude Code). */
  takes_code: boolean;
  error: string | null;
  ended_at: string | null;
  /** The environment variable that supplies the credential: a login does not replace it. */
  credential_var: string | null;
}
export interface LoginStatus { agent: string; installed: boolean; signed_in: boolean; credential_var: string | null }

interface Login { child: ChildProcess; output: string; state: "running" | "done" | "failed"; error: string | null; ended_at: string | null; timer: NodeJS.Timeout }

// The one-time code of Codex expires after this time, too.
const LOGIN_MS = 15 * 60_000;
const STATUS_MS = 10_000;
const OUTPUT_MAX = 64 << 10;

const logins = new Map<string, Login>();

/** The output without terminal hyperlinks and colors. */
const plain = (s: string) => s.replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;]*m/g, "");

/** The link and one-time code in the output so far. Each counts once the text after it has arrived. */
export function loginPrompt(agent: string, output: string): { url: string | null; code: string | null } {
  const text = plain(output);
  return {
    url: /https:\/\/\S+(?=\s)/.exec(text)?.[0] ?? null,
    code: HARNESSES[agent].login.takesCode ? null : /^[ \t]*([A-Z0-9]{4,}-[A-Z0-9]{4,})[ \t]*\n/m.exec(text)?.[1] ?? null,
  };
}

/** The last line of a failed login, without the prompt before it. */
export function loginError(output: string): string | null {
  const line = plain(output).split("\n").map((l) => l.replace(/^.*if prompted > /, "").trim()).filter(Boolean).pop();
  return line ? line.slice(0, 500) : null;
}

export function credentialVar(agent: string, env: NodeJS.ProcessEnv = process.env): string | null {
  return HARNESSES[agent].login.credentialVars.find((k) => env[k]) ?? null;
}

// The functions below take a name in HARNESSES; the server checks it (http.ts).

export function readLogin(agent: string): LoginView {
  const l = logins.get(agent);
  const prompt = l?.state === "running" ? loginPrompt(agent, l.output) : { url: null, code: null };
  return {
    agent, state: l?.state ?? "none", ...prompt, takes_code: HARNESSES[agent].login.takesCode,
    error: l?.error ?? null, ended_at: l?.ended_at ?? null, credential_var: credentialVar(agent),
  };
}

/** Start the CLI's login, or return the one that runs. */
export function startLogin(agent: string): LoginView {
  const h = HARNESSES[agent];
  if (logins.get(agent)?.state === "running") return readLogin(agent);
  const child = spawn(h.bin, h.login.args, { stdio: ["pipe", "pipe", "pipe"] });
  const login: Login = {
    child, output: "", state: "running", error: null, ended_at: null,
    timer: setTimeout(() => {
      end("failed", "The sign-in took longer than 15 minutes. Start again.");
      child.kill();
    }, LOGIN_MS),
  };
  const end = (state: "done" | "failed", error: string | null) => {
    if (login.state !== "running") return;
    clearTimeout(login.timer);
    login.state = state;
    login.error = error;
    login.ended_at = iso(now());
    login.output = "";
  };
  const read = (d: string) => { login.output = (login.output + d).slice(-OUTPUT_MAX); };
  child.stdout!.setEncoding("utf8").on("data", read);
  child.stderr!.setEncoding("utf8").on("data", read);
  child.stdin!.on("error", () => {});
  child.on("error", (e) => end("failed", `cannot start ${h.bin}: ${e.message}`));
  child.on("close", (code) => end(code === 0 ? "done" : "failed", code === 0 ? null : loginError(login.output) ?? `${h.bin} exited with code ${code}`));
  logins.set(agent, login);
  return readLogin(agent);
}

/** Pass the code from the sign-in page to the CLI. Null when no login runs. */
export function sendLoginCode(agent: string, code: string): LoginView | null {
  const l = logins.get(agent);
  if (l?.state !== "running") return null;
  l.child.stdin!.write(`${code}\n`);
  return readLogin(agent);
}

export function cancelLogin(agent: string): LoginView {
  const l = logins.get(agent);
  if (l?.state === "running") {
    clearTimeout(l.timer);
    logins.delete(agent);
    l.child.kill();
  }
  return readLogin(agent);
}

/**
 * Whether each CLI has a login. The CLI reports what it has stored: it does
 * not ask the provider, so an expired or revoked login can still count.
 */
export function loginStatuses(): Promise<LoginStatus[]> {
  return Promise.all(Object.values(HARNESSES).map((h) => new Promise<LoginStatus>((resolve) => {
    execFile(h.bin, h.login.statusArgs, { timeout: STATUS_MS, encoding: "utf8" }, (err, stdout) => {
      const installed = (err as NodeJS.ErrnoException | null)?.code !== "ENOENT";
      resolve({ agent: h.name, installed, signed_in: installed && h.login.signedIn(!err, stdout), credential_var: credentialVar(h.name) });
    });
  })));
}

process.on("exit", () => { for (const l of logins.values()) if (l.state === "running") l.child.kill(); });
