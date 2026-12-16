// Runs Vite inside the dashboard server (dashboard/server/main.ts), so the
// page is always served from this source with live reload on the server's
// own port. This module lives here so that `import "vite"` resolves from
// this directory's node_modules (bin/dashboard installs them).
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export interface PageServer {
  /** Connect middleware: serves source modules and assets, else calls next(). */
  middlewares: (req: http.IncomingMessage, res: http.ServerResponse, next: (err?: unknown) => void) => void;
  /** index.html for a page URL, with Vite's client script added. */
  html(url: string): Promise<string>;
  close(): Promise<void>;
}

export async function startVite(server: http.Server): Promise<PageServer> {
  const vite = await createServer({
    root: ROOT,
    configFile: path.join(ROOT, "vite.config.ts"),
    appType: "custom",
    clearScreen: false,
    logLevel: "warn",
    // Live reload shares the dashboard server's port.
    server: { middlewareMode: true, hmr: { server } },
  });
  return {
    middlewares: vite.middlewares,
    html: async (url) => vite.transformIndexHtml(url, fs.readFileSync(path.join(ROOT, "index.html"), "utf8")),
    close: () => vite.close(),
  };
}
