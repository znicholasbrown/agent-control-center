// Serve the control-center status page on 127.0.0.1.
//
//   node dashboard/server/main.ts [--root DIR] [--port N] [--port-file PATH] [--local-every S]
//                                 [--network-every S] [--no-network] [--idle-after S] [--open]
//
// The page comes from dashboard/web-src through Vite (web-src/dev-server.ts);
// its node modules must be installed (dashboard/ensure-deps.sh).
// --port N (or CC_DASHBOARD_PORT) takes that port or fails. Without it, the
// server takes the first free port from 7480 to 7499, else any free port.
// --port-file writes the bound port there once the server listens.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { migrateDispatches } from "./chat.ts";
import { migrateStateDirs } from "./state-dirs.ts";
import { defaultRoot, parseArgs } from "./cli.ts";
import { State, makeServer } from "./http.ts";
import type { PageServer } from "../web-src/dev-server.ts";

const USAGE = "usage: main.ts [-h] [--root ROOT] [--port PORT] [--port-file PORT_FILE] [--local-every LOCAL_EVERY]\n"
  + "               [--network-every NETWORK_EVERY] [--no-network] [--idle-after IDLE_AFTER] [--open]";
const DEFAULT_PORT = 7480;
const PORT_TRIES = 20;
const DEV_SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web-src", "dev-server.ts");

function int(v: string | undefined, name: string, dflt: number): number {
  if (v === undefined) return dflt;
  if (!/^\s*[+-]?\d+\s*$/.test(v)) {
    process.stderr.write(`${USAGE}\nmain.ts: error: argument ${name}: invalid int value: '${v}'\n`);
    process.exit(2);
  }
  return parseInt(v, 10);
}

function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(cmd, [url], { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}

const a = parseArgs(process.argv.slice(2), ["--no-network", "--open"],
  ["--root", "--port", "--port-file", "--local-every", "--network-every", "--idle-after"], USAGE);
const given = a.port ?? process.env.CC_DASHBOARD_PORT;
const fixed = given !== undefined && given !== "";
let port = fixed ? int(given, "--port", DEFAULT_PORT) : DEFAULT_PORT;
const state = new State(a.root || process.env.CC_ROOT || defaultRoot(),
  int(a.local_every, "--local-every", 60), int(a.network_every, "--network-every", 600), !a.no_network);
state.idleAfter = int(a.idle_after, "--idle-after", 900);
// Session folders move to their current names, and dispatches from before chats get a chat, so the page lists them. The step is
// guarded and idempotent; acc dispatch and acc session run it too.
try {
  migrateStateDirs(state.center.root);
  migrateDispatches(state.center.root);
} catch (e) {
  state.startErrors.push(`session migration failed: ${e instanceof Error ? e.message : String(e)}`);
}
const token = crypto.randomBytes(24).toString("base64url");
const loadPage = async (srv: import("node:http").Server): Promise<PageServer> =>
  (await import(pathToFileURL(DEV_SERVER).href) as typeof import("../web-src/dev-server.ts")).startVite(srv);
const server = makeServer(state, token, loadPage);

server.on("error", (e: NodeJS.ErrnoException) => {
  // Without a fixed port, step past ports in use, then let the OS pick.
  if (e.code === "EADDRINUSE" && !fixed && port !== 0) {
    port = port < DEFAULT_PORT + PORT_TRIES - 1 ? port + 1 : 0;
    server.listen(port, "127.0.0.1");
    return;
  }
  console.error(`dashboard: cannot listen on 127.0.0.1:${port}: ${e.message}`);
  console.error("dashboard: another dashboard may be running; open it, or pass a different --port");
  process.exit(1);
});
server.on("listening", () => {
  const addr = server.address();
  port = typeof addr === "object" && addr ? addr.port : port;
  state.port = port;
  const url = `http://127.0.0.1:${port}/`;
  if (a.port_file) fs.writeFileSync(a.port_file, `${port}\n`);
  void state.loop();
  console.log(`dashboard: serving ${state.center.name()} at ${url} (Ctrl-C to stop)`);
  if (a.open) openBrowser(url);
});
server.listen(port, "127.0.0.1");
process.on("SIGINT", () => process.exit(0));
// Without this, a stop runs no exit handlers, and a login that runs would stay (login.ts).
process.on("SIGTERM", () => process.exit(0));
