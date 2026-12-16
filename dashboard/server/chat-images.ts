// Images pasted into a chat message. The page uploads each image once; the
// server stores it outside every center, named by the SHA-256 of its bytes,
// so one folder serves every center and a second paste of the same image
// reuses the file. A sent message names its images as lines at its end
// ("[Image #1]: /abs/path.png"), and the agent opens each file with its own
// file tools. The folder is $ACC_IMAGE_DIR, else
// ${XDG_DATA_HOME:-~/.local/share}/agent-control-center/chat-images.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ValueError } from "./util.ts";

/** The largest image the page may upload, in bytes. */
export const IMAGE_MAX = 10 << 20;
/** A stored image's file name: the hash and the type's extension. */
export const IMAGE_NAME = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export function imageDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.ACC_IMAGE_DIR) return env.ACC_IMAGE_DIR;
  const data = env.XDG_DATA_HOME || path.join(env.HOME || os.homedir(), ".local", "share");
  return path.join(data, "agent-control-center", "chat-images");
}

/** The image type from the file's first bytes, or null. The type the page names is not trusted. */
export function imageKind(b: Buffer): "png" | "jpg" | "gif" | "webp" | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString("latin1"))) return "gif";
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

/** Stores the image and returns its file name. Throws ValueError for a file that is not a known image type. */
export function saveImage(dir: string, bytes: Buffer): string {
  if (!bytes.length || bytes.length > IMAGE_MAX) throw new ValueError("the image is empty or larger than 10 MB");
  const kind = imageKind(bytes);
  if (!kind) throw new ValueError("only PNG, JPEG, GIF, and WebP images can be pasted");
  const name = `${crypto.createHash("sha256").update(bytes).digest("hex")}.${kind}`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = path.join(dir, name);
  if (!fs.existsSync(f)) {
    // Write then rename, so that a reader never sees half a file.
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, bytes, { mode: 0o600 });
    fs.renameSync(tmp, f);
  }
  return name;
}

/** The stored file of a name, or null for a bad or missing name. */
export function imageFile(dir: string, name: string): { file: string; type: string } | null {
  const m = IMAGE_NAME.exec(name);
  if (!m) return null;
  const file = path.join(dir, name);
  return fs.existsSync(file) ? { file, type: TYPES[m[1]] } : null;
}

/**
 * The message with its images named at the end, one line each, in number
 * order. Each image must be stored already. Throws ValueError otherwise.
 */
export function withImages(dir: string, message: string, images: { n: number; name: string }[]): string {
  if (!images.length) return message;
  const lines = [...images].sort((a, b) => a.n - b.n).map(({ n, name }) => {
    const f = imageFile(dir, name);
    if (!Number.isInteger(n) || n < 1 || !f) throw new ValueError(`no pasted image ${name}`);
    return `[Image #${n}]: ${f.file}`;
  });
  return `${message.replace(/\s+$/, "")}\n\n${lines.join("\n")}`;
}

// Other files (any type) attached to a message: stored in files/<sha256>/<name>
// under the same folder, so the agent sees the original name. A message names
// them as "[File #n]: /abs/path" lines. A file from the project needs no
// upload: its line names the project file itself.

/** A stored file's name: files/<hash>/<a safe file name>. */
export const FILE_NAME = /^files\/[0-9a-f]{64}\/[A-Za-z0-9][A-Za-z0-9._ ()+-]{0,119}$/;

/** A file name the store accepts: other characters become "_", at most 120 characters. */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/[^A-Za-z0-9._ ()+-]/g, "_").slice(0, 120).trim();
  return /^[A-Za-z0-9]/.test(base) ? base : `file${base}`.slice(0, 120);
}

/**
 * Stores an attached file. An image (by its bytes) goes in as a pasted image;
 * any other file goes in under files/. Returns the kind and the stored name.
 */
export function saveUpload(dir: string, bytes: Buffer, filename: string): { kind: "image" | "file"; name: string } {
  if (!bytes.length || bytes.length > IMAGE_MAX) throw new ValueError("the file is empty or larger than 10 MB");
  if (imageKind(bytes)) return { kind: "image", name: saveImage(dir, bytes) };
  const hash = crypto.createHash("sha256").update(bytes).digest("hex");
  const name = `files/${hash}/${safeName(filename)}`;
  const f = path.join(dir, ...name.split("/"));
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, bytes, { mode: 0o600 });
    fs.renameSync(tmp, f);
  }
  return { kind: "file", name };
}

/** The stored file of a name, or null for a bad or missing name. */
export function uploadFile(dir: string, name: string): string | null {
  if (!FILE_NAME.test(name)) return null;
  const f = path.join(dir, ...name.split("/"));
  return fs.existsSync(f) ? f : null;
}

export type FileRef = { n: number; name: string } | { n: number; path: string };

/**
 * The message with its images and files named at the end, one line each, in
 * number order. `project` turns a project path (center-relative) into its
 * real path, or null when it is not a file of the chat's project. Throws
 * ValueError for a missing image or file.
 */
export function withAttachments(dir: string, message: string, images: { n: number; name: string }[], files: FileRef[],
  project: (rel: string) => string | null): string {
  const lines: { n: number; line: string }[] = [];
  for (const { n, name } of images) {
    const f = imageFile(dir, name);
    if (!Number.isInteger(n) || n < 1 || !f) throw new ValueError(`no pasted image ${name}`);
    lines.push({ n, line: `[Image #${n}]: ${f.file}` });
  }
  for (const r of files) {
    if (!Number.isInteger(r.n) || r.n < 1) throw new ValueError("bad file number");
    const f = "name" in r ? uploadFile(dir, r.name) : project(r.path);
    if (!f) throw new ValueError(`no attached file ${"name" in r ? r.name : r.path}`);
    lines.push({ n: r.n, line: `[File #${r.n}]: ${f}` });
  }
  if (!lines.length) return message;
  return `${message.replace(/\s+$/, "")}\n\n${lines.sort((a, b) => a.n - b.n).map((l) => l.line).join("\n")}`;
}
