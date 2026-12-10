// Custom project icons: SVG files copied from the repos a center works on,
// or from any folder in the center.
//
// icons/sets.json (committed in the center) lists the categories, in picker
// order, and where each one's files come from. The template ships four:
// "general" (shown together with Lucide), "brands" (logos), "status" (states
// such as running or failed), and "languages" (languages and file types).
// A category's "icon" is the Lucide icon on its button in the picker.
//   { "sets": [ { "id": "brands", "label": "Brands", "sources": [
//       { "repo": "web-ui", "path": "public/logos", "strip": ["logo-"] },
//       { "repo": "web-ui", "path": "src/icons", "include": ["github.svg", "slack*.svg"] },
//       { "path": "icons/added/brands" } ] } ] }
// A source path is a folder (its *.svg files, not recursive) or one .svg file.
// With "repo", the path is inside that repo's read-only main clone (any
// projects/*/code/<repo>/main); without it, the path is inside the center.
// "include" and "exclude" are file-name patterns ("*" matches any run of
// characters); "strip" removes those parts from the icon names, "prefix"
// puts a word in front of each name (once), and "name" names a one-file
// source. Sources
// come in priority order: when two different files get the same name in a
// category, the first one wins.
//
// `bin/icons sync` copies each category into icons/<category>/<name>.svg and
// writes icons/index.json. A PROJECT.md then names one as
// `icon: <category>/<name>`. Files from outside any repo live in
// icons/added/ (see skills/add-icons).
// The page shows a one-color icon as a mask filled with the project color,
// and a multi-color icon (a brand logo) as an image, so it keeps its colors.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDir, isFile, listDir, subdirs } from "./util.ts";

export const ICON_REF = /^([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const MAX_BYTES = 256 * 1024;

export interface IconEntry { name: string; mono: boolean }
export interface IconSet { id: string; label: string; icon?: string; icons: IconEntry[] }
export interface IconIndex { sets: IconSet[] }

interface SourceSpec { repo?: string; path: string; include?: string[]; exclude?: string[]; strip?: string[]; prefix?: string; name?: string }
interface SetSpec { id: string; label: string; icon?: string; sources?: SourceSpec[] }

export const iconsDir = (root: string) => path.join(root, "icons");

/** icons/index.json, or no sets when the center has none. */
export function readIndex(root: string): IconIndex {
  const f = path.join(iconsDir(root), "index.json");
  if (!isFile(f)) return { sets: [] };
  try {
    const data = JSON.parse(fs.readFileSync(f, "utf8"));
    return Array.isArray(data?.sets) ? data : { sets: [] };
  } catch {
    return { sets: [] };
  }
}

export function iconExists(root: string, ref: string): boolean {
  const m = ICON_REF.exec(ref);
  return !!m && isFile(path.join(iconsDir(root), m[1], `${m[2]}.svg`));
}

/** The file for /icons/<category>/<name>.svg, or null. */
export function iconFile(root: string, set: string, file: string): string | null {
  const m = /^(.+)\.svg$/.exec(file);
  if (!m || !ICON_REF.test(`${set}/${m[1]}`)) return null;
  const f = path.join(iconsDir(root), set, file);
  return isFile(f) ? f : null;
}

/** lowercase, runs of other characters become one hyphen: "Tool-AWS_color" -> "tool-aws-color". */
export function iconName(file: string): string {
  return path.basename(file, path.extname(file)).toLowerCase()
    .replace(/\+/g, "plus").replace(/#/g, "sharp")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "icon";
}

/**
 * Check an SVG and return a clean copy, or the reason it is skipped. The page
 * never inlines these files, so script cannot run from them there; the checks
 * protect anyone who opens a file directly.
 */
export function sanitize(svg: string): { svg: string } | { skip: string } {
  if (Buffer.byteLength(svg) > MAX_BYTES) return { skip: "larger than 256 KB" };
  let s = svg.replace(/^﻿/, "").replace(/<\?xml[^>]*\?>/g, "").replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, (d) => (/<!ENTITY/i.test(d) ? "\0" : "")).trim();
  if (s.includes("\0")) return { skip: "declares entities" };
  if (!/^<svg[\s>]/i.test(s)) return { skip: "not an SVG document" };
  if (/<\s*(script|foreignObject|iframe|embed|object)\b/i.test(s)) return { skip: "contains script or embedded content" };
  if (/javascript:/i.test(s)) return { skip: "contains a javascript: link" };
  s = s.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, "");
  for (const m of s.matchAll(/(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const v = (m[2] ?? m[3] ?? "").trim();
    if (!v.startsWith("#") && !/^data:image\/(png|jpe?g|gif|webp);/i.test(v)) return { skip: "links to an outside file" };
  }
  if (/url\(\s*['"]?(?!#)/i.test(s)) return { skip: "loads an outside file" };
  // a file with width and height but no viewBox does not scale; add one
  const open = /^<svg\b[^>]*>/i.exec(s)![0];
  if (!/\sviewBox\s*=/i.test(open)) {
    const w = /\swidth\s*=\s*["']?([\d.]+)/i.exec(open)?.[1];
    const h = /\sheight\s*=\s*["']?([\d.]+)/i.exec(open)?.[1];
    if (w && h) s = s.replace(/^<svg\b/i, `<svg viewBox="0 0 ${w} ${h}"`);
  }
  if (!/\sxmlns\s*=/i.test(open)) s = s.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return { svg: s + "\n" };
}

/** One neutral color (or none named, which is black) means the shape can take the project color. */
export function isMono(svg: string): boolean {
  if (/<(linearGradient|radialGradient|pattern|image)\b/i.test(svg)) return false;
  const colors = new Set<string>();
  const add = (v: string) => {
    const c = v.trim().toLowerCase().replace(/\s+/g, "");
    if (!c || ["none", "currentcolor", "transparent", "inherit"].includes(c) || c.startsWith("url(")) return;
    colors.add(c === "#000" || c === "black" ? "#000000" : c === "#fff" || c === "white" ? "#ffffff" : c);
  };
  for (const m of svg.matchAll(/\b(?:fill|stroke|stop-color|color)\s*=\s*["']([^"']*)["']/gi)) add(m[1]);
  for (const m of svg.matchAll(/\b(?:fill|stroke|stop-color)\s*:\s*([^;"'}]+)/gi)) add(m[1]);
  if (colors.size > 1) return false;
  const [c] = colors;
  return c === undefined || isNeutral(c);
}

/** Black, white, a gray, or near black: a shape meant to take a color, not a brand color. */
function isNeutral(c: string): boolean {
  let hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(c)?.[1];
  if (!hex) return /^(black|white|gray|grey)$/.test(c) || /^rgba?\((\d+),\1,\1[,)]/.test(c);
  if (hex.length === 3) hex = [...hex].map((h) => h + h).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex!.slice(i, i + 2), 16));
  // near black (#030615) or close to gray counts too
  return Math.max(r, g, b) < 48 || Math.max(r, g, b) - Math.min(r, g, b) < 24;
}

/** projects/<any>/code/<repo>/main, preferring one that exists. */
export function findMainClone(root: string, repo: string): string | null {
  for (const p of subdirs(path.join(root, "projects"))) {
    const d = path.join(root, "projects", p, "code", repo, "main");
    if (isDir(path.join(d, ".git")) || isFile(path.join(d, ".git"))) return d;
  }
  return null;
}

function readSpec(root: string): SetSpec[] {
  const f = path.join(iconsDir(root), "sets.json");
  if (!isFile(f)) throw new Error(`${f} not found; see the README section "Project icons"`);
  const data = JSON.parse(fs.readFileSync(f, "utf8"));
  const sets: SetSpec[] = Array.isArray(data?.sets) ? data.sets : [];
  for (const s of sets) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id ?? "")) throw new Error(`bad set id: ${JSON.stringify(s.id)}`);
    if (s.sources !== undefined && !Array.isArray(s.sources)) throw new Error(`set ${s.id}: sources must be a list`);
  }
  return sets;
}

export interface SyncReport { sets: { id: string; count: number }[]; skipped: string[]; missing: string[]; duplicates: string[] }

/** Remove whole hyphen-separated parts: stripPart("tool-airflow-color", "tool-") is "airflow-color". */
export function stripPart(name: string, part: string): string {
  const want = iconName(part).split("-");
  const segs = name.split("-");
  const out: string[] = [];
  for (let i = 0; i < segs.length;) {
    if (want.every((w, j) => segs[i + j] === w)) i += want.length;
    else out.push(segs[i++]);
  }
  return out.length ? out.join("-") : name;
}

/** File-name patterns: "*" matches any run of characters; case is ignored. */
function globs(gs: string[] | undefined): RegExp[] {
  return (gs ?? []).map((g) => new RegExp(`^${g.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i"));
}

/** Copy every category from its sources into icons/<category>/ and rewrite icons/index.json. */
export function syncIcons(root: string): SyncReport {
  const dir = iconsDir(root);
  const report: SyncReport = { sets: [], skipped: [], missing: [], duplicates: [] };
  const index: IconIndex = { sets: [] };
  for (const spec of readSpec(root)) {
    const files: { file: string; name: string }[] = [];
    for (const src of spec.sources ?? []) {
      const base = src.repo ? findMainClone(root, src.repo) : path.resolve(root);
      const p = base && path.resolve(base, src.path ?? "");
      if (!base || !p || !p.startsWith(base + path.sep) || (!isDir(p) && !isFile(p))) {
        report.missing.push(`${spec.id}: ${src.repo ? `${src.repo}/` : ""}${src.path}`);
        continue;
      }
      const inc = globs(src.include);
      const exc = globs(src.exclude);
      const want = (f: string) => (!inc.length || inc.some((re) => re.test(f))) && !exc.some((re) => re.test(f));
      const named = (f: string) => {
        let n = iconName(f);
        for (const x of src.strip ?? []) n = stripPart(n, x);
        const pre = src.prefix ? iconName(src.prefix) : "";
        return pre && n !== pre && !n.startsWith(`${pre}-`) ? `${pre}-${n}` : n;
      };
      if (isFile(p)) files.push({ file: p, name: src.name ? iconName(src.name) : named(p) });
      else {
        for (const f of listDir(p)) {
          if (f.toLowerCase().endsWith(".svg") && isFile(path.join(p, f)) && want(f)) files.push({ file: path.join(p, f), name: named(f) });
        }
      }
    }
    const out = new Map<string, { svg: string; mono: boolean }>();
    const seen = new Set<string>();
    for (const { file: f, name } of files) {
      const r = sanitize(fs.readFileSync(f, "utf8"));
      if ("skip" in r) {
        report.skipped.push(`${spec.id}: ${path.basename(f)} (${r.skip})`);
        continue;
      }
      const hash = crypto.createHash("sha256").update(r.svg).digest("hex");
      if (seen.has(hash)) continue;
      seen.add(hash);
      if (out.has(name)) {
        report.duplicates.push(`${spec.id}/${name}: kept the first, left out ${path.basename(f)}`);
        continue;
      }
      out.set(name, { svg: r.svg, mono: isMono(r.svg) });
    }
    const setDir = path.join(dir, spec.id);
    fs.mkdirSync(setDir, { recursive: true });
    for (const f of listDir(setDir)) if (f.endsWith(".svg") && !out.has(f.slice(0, -4))) fs.rmSync(path.join(setDir, f));
    for (const [name, v] of out) {
      const f = path.join(setDir, `${name}.svg`);
      if (!isFile(f) || fs.readFileSync(f, "utf8") !== v.svg) fs.writeFileSync(f, v.svg);
    }
    const icons = [...out].map(([name, v]) => ({ name, mono: v.mono })).sort((a, b) => a.name.localeCompare(b.name));
    index.sets.push({ id: spec.id, label: spec.label || spec.id, ...(spec.icon ? { icon: spec.icon } : {}), icons });
    report.sets.push({ id: spec.id, count: icons.length });
  }
  const known = new Set(index.sets.map((s) => s.id));
  for (const d of subdirs(dir)) if (!known.has(d) && d !== "added") report.skipped.push(`${d}/: not in sets.json, left in place`);
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify(index, null, 1) + "\n");
  return report;
}
