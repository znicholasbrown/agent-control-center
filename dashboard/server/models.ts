// The models each harness offers, for the model picker of the chat page.
// Both harnesses keep the catalog they fetched on disk; this reads those
// files and never calls a network service. A missing or unreadable file
// gives an empty list: the picker still takes a typed name.
//   Claude Code: ~/.claude/cache/model-catalog/*-cc.json (catalog.config.models)
//   Codex:       ~/.codex/models_cache.json (models with visibility "list", by priority)
import fs from "node:fs";
import path from "node:path";

export interface ModelChoice { id: string; name: string }

function readJson(f: string): any {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
}

/** The newest Claude Code catalog file, or null. */
function claudeCatalog(home: string): string | null {
  const dir = path.join(home, ".claude", "cache", "model-catalog");
  let best: { f: string; at: number } | null = null;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  for (const n of names) {
    if (!n.endsWith("-cc.json")) continue;
    const f = path.join(dir, n);
    try {
      const at = fs.statSync(f).mtimeMs;
      if (!best || at > best.at) best = { f, at };
    } catch { /* gone meanwhile */ }
  }
  return best?.f ?? null;
}

const choice = (id: unknown, name: unknown): ModelChoice | null =>
  typeof id === "string" && id && !id.startsWith("-") ? { id, name: typeof name === "string" && name ? name : id } : null;

export function claudeModels(home: string): ModelChoice[] {
  const f = claudeCatalog(home);
  const models = f ? readJson(f)?.catalog?.config?.models : null;
  if (!Array.isArray(models)) return [];
  // The main section first (the models Claude Code offers at the top), then the rest, in file order.
  const main = models.filter((m) => m?.section === "main");
  const rest = models.filter((m) => m?.section !== "main");
  return [...main, ...rest].map((m) => choice(m?.id, m?.name)).filter((m): m is ModelChoice => m !== null);
}

export function codexModels(home: string): ModelChoice[] {
  const models = readJson(path.join(home, ".codex", "models_cache.json"))?.models;
  if (!Array.isArray(models)) return [];
  return models
    .filter((m) => m?.visibility === "list")
    .sort((a, b) => (Number(a?.priority) || 0) - (Number(b?.priority) || 0))
    .map((m) => choice(m?.slug, m?.display_name))
    .filter((m): m is ModelChoice => m !== null);
}

/** Each harness's models, keyed by harness name. */
export function harnessModels(home: string): Record<string, ModelChoice[]> {
  return { claude: claudeModels(home), codex: codexModels(home) };
}
