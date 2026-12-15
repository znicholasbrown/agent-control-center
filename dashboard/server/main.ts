// Serve the control-center status page on 127.0.0.1.
//
//   node dashboard/server/main.ts [--root DIR] [--port N] [--local-every S] [--network-every S]
//                                 [--no-network] [--idle-after S] [--open]
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { migrateDispatches } from "./chat.ts";
import { defaultRoot, parseArgs } from "./cli.ts";
import { State, makeServer } from "./http.ts";

const USAGE = "usage: main.ts [-h] [--root ROOT] [--port PORT] [--local-every LOCAL_EVERY]\n"
  + "               [--network-every NETWORK_EVERY] [--no-network] [--idle-after IDLE_AFTER] [--open]";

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
  ["--root", "--port", "--local-every", "--network-every", "--idle-after"], USAGE);
const port = int(a.port ?? process.env.CC_DASHBOARD_PORT, "--port", 7480);
const state = new State(a.root || process.env.CC_ROOT || defaultRoot(),
  int(a.local_every, "--local-every", 60), int(a.network_every, "--network-every", 600), !a.no_network);
state.idleAfter = int(a.idle_after, "--idle-after", 900);
state.port = port;
// Dispatches from before chats get a chat, so the page lists them. The step is
// guarded and idempotent; acc dispatch and acc chat run it too.
try {
  migrateDispatches(state.center.root);
} catch (e) {
  state.startErrors.push(`dispatch migration failed: ${e instanceof Error ? e.message : String(e)}`);
}
const token = crypto.randomBytes(24).toString("base64url");
const server = makeServer(state, port, token);
const url = `http://127.0.0.1:${port}/`;

server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(`dashboard: cannot listen on 127.0.0.1:${port}: ${e.message}`);
  console.error("dashboard: another dashboard may be running; open it, or pass --port");
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  void state.loop();
  console.log(`dashboard: serving ${state.center.name()} at ${url} (Ctrl-C to stop)`);
  if (a.open) openBrowser(url);
});
process.on("SIGINT", () => process.exit(0));
