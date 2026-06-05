import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Media handling for Kling inputs.
 *
 * Kling media fields (image / video / audio) accept EITHER a public URL OR a
 * Base64-encoded payload. This module resolves whatever the caller passes:
 *
 *   - http(s):// URL  -> passed through unchanged (Kling fetches it)
 *   - data: URI       -> the bare base64 payload is extracted
 *   - file:// URI or
 *     local filesystem path -> read from disk and Base64-encoded
 *
 * This deliberately avoids uploading user files to any third-party bucket.
 * Local files never leave the machine except as the Base64 body of the Kling
 * request itself.
 */

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
};

export function mimeForPath(p: string): string {
  return MIME_BY_EXT[path.extname(p).toLowerCase()] ?? "application/octet-stream";
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

function localPathFrom(value: string): string | null {
  const v = value.trim();
  if (v.startsWith("file://")) {
    try {
      return fileURLToPath(v);
    } catch {
      return v.slice("file://".length);
    }
  }
  if (isHttpUrl(v) || v.startsWith("data:")) return null;
  // Treat everything else as a local path (absolute or relative).
  return v;
}

export interface ResolveMediaOptions {
  /**
   * "auto" (default): URLs pass through, local files become Base64.
   * "base64": always return a bare Base64 string (downloads remote URLs first).
   * "url": require an http(s) URL; throws for local files.
   */
  mode?: "auto" | "base64" | "url";
  /** Max bytes allowed for Base64 encoding of local/remote files. */
  maxBytes?: number;
}

/**
 * Resolve a single media input into the string Kling expects (URL or bare Base64).
 */
export async function resolveMedia(
  value: string,
  opts: ResolveMediaOptions = {},
): Promise<string> {
  const mode = opts.mode ?? "auto";
  const trimmed = value.trim();

  if (trimmed.startsWith("data:")) {
    const comma = trimmed.indexOf(",");
    const payload = comma >= 0 ? trimmed.slice(comma + 1) : trimmed;
    if (mode === "url") throw new Error("This field requires a public URL, not a data: URI.");
    return payload;
  }

  if (isHttpUrl(trimmed)) {
    if (mode === "base64") return await urlToBase64(trimmed, opts.maxBytes);
    return trimmed;
  }

  const local = localPathFrom(trimmed);
  if (local === null) return trimmed;

  if (mode === "url") {
    throw new Error(
      `This field requires a public URL, but a local path was given: ${local}. ` +
        `Host the file at an http(s) URL first.`,
    );
  }
  return await fileToBase64(local, opts.maxBytes);
}

export async function fileToBase64(filePath: string, maxBytes?: number): Promise<string> {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    throw new Error(`File not found: ${filePath}`);
  }
  if (maxBytes && stat.size > maxBytes) {
    throw new Error(
      `File ${path.basename(filePath)} is ${(stat.size / 1024 / 1024).toFixed(1)}MB, ` +
        `which exceeds the ${(maxBytes / 1024 / 1024).toFixed(0)}MB limit for this field.`,
    );
  }
  const buf = await fs.readFile(filePath);
  return buf.toString("base64");
}

async function urlToBase64(url: string, maxBytes?: number): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  const ab = await res.arrayBuffer();
  if (maxBytes && ab.byteLength > maxBytes) {
    throw new Error(`Remote file exceeds the ${(maxBytes / 1024 / 1024).toFixed(0)}MB limit.`);
  }
  return Buffer.from(ab).toString("base64");
}

/**
 * Download a result URL to disk. Returns the absolute file path written.
 */
export async function downloadToFile(
  url: string,
  destDir: string,
  filename?: string,
): Promise<string> {
  await fs.mkdir(destDir, { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  const ab = await res.arrayBuffer();

  let name = filename;
  if (!name) {
    const fromUrl = path.basename(new URL(url).pathname) || "download";
    name = fromUrl.includes(".") ? fromUrl : `${fromUrl}.bin`;
  }
  const dest = path.join(destDir, name);
  await fs.writeFile(dest, Buffer.from(ab));
  return dest;
}
