// bin/icons: copy custom project icons from repo main clones into icons/.
//
//   node dashboard/server/icons-cli.ts --root DIR [sync | list]
import { readIndex, syncIcons } from "./icons.ts";

const args = process.argv.slice(2);
let root = process.cwd();
const ri = args.indexOf("--root");
if (ri >= 0) root = args.splice(ri, 2)[1];
const cmd = args[0] ?? "list";

if (cmd === "sync") {
  const r = syncIcons(root);
  for (const s of r.sets) console.log(`${s.id}: ${s.count} icons`);
  if (r.missing.length) console.log(`\nSources not found (clone the repo's main first):\n  ${r.missing.join("\n  ")}`);
  if (r.skipped.length) console.log(`\nSkipped:\n  ${r.skipped.join("\n  ")}`);
  if (r.duplicates.length) console.log(`\nSame name as an earlier icon (add "strip" or reorder sources to change):\n  ${r.duplicates.join("\n  ")}`);
} else if (cmd === "list") {
  const idx = readIndex(root);
  if (!idx.sets.length) console.log("No custom icons. Run /add-icons in an agent session, or add sources to icons/sets.json and run bin/icons sync.");
  for (const s of idx.sets) console.log(`${s.id} (${s.label}): ${s.icons.length} icons`);
} else {
  console.error("usage: icons [sync | list]");
  process.exit(2);
}
