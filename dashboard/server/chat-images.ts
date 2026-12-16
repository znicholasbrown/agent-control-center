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
