export const ALLOWED_MEDIA_FOLDERS = [
  "photos",
  "voice",
  "videos",
  "certificates",
] as const;

export type AllowedMediaFolder = (typeof ALLOWED_MEDIA_FOLDERS)[number];

const SAFE_KEY_SEGMENT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|webm|m4a|mp4|pdf)$/i;

export function isAllowedMediaFolder(folder: string): folder is AllowedMediaFolder {
  return (ALLOWED_MEDIA_FOLDERS as readonly string[]).includes(folder);
}

export function isSafeObjectKeySegment(keySegment: string): boolean {
  return SAFE_KEY_SEGMENT_RE.test(keySegment);
}

function parseSingleByteRange(
  rangeHeader: string,
  totalSize: number
): { offset: number; length: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const startStr = match[1] ?? "";
  const endStr = match[2] ?? "";

  if (startStr === "" && endStr === "") return "unsatisfiable";
  if (totalSize === 0) return "unsatisfiable";

  if (startStr === "") {
    const suffixLen = Number(endStr);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return "unsatisfiable";
    const length = Math.min(suffixLen, totalSize);
    return { offset: totalSize - length, length };
  }

  const start = Number(startStr);
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
    return "unsatisfiable";
  }

  if (endStr === "") {
    return { offset: start, length: totalSize - start };
  }

  const end = Number(endStr);
  if (!Number.isFinite(end) || end < start) {
    return "unsatisfiable";
  }

  const clampedEnd = Math.min(end, totalSize - 1);
  return { offset: start, length: clampedEnd - start + 1 };
}

export class R2StorageService {
  private readonly bucket: R2Bucket;

  constructor(bucket: R2Bucket) {
    this.bucket = bucket;
  }

  async putObject(
    folder: AllowedMediaFolder,
    ext: string,
    bytes: Uint8Array | ArrayBuffer,
    contentType: string
  ): Promise<string> {
    const r2Key = `${folder}/${crypto.randomUUID()}.${ext}`;
    await this.bucket.put(r2Key, bytes, {
      httpMetadata: {
        contentType,
      },
    });
    return r2Key;
  }

  async putExactKey(
    r2Key: string,
    bytes: Uint8Array | ArrayBuffer | string,
    contentType: string
  ): Promise<void> {
    await this.bucket.put(r2Key, bytes, {
      httpMetadata: {
        contentType,
      },
    });
  }

  async deleteObject(r2Key: string | null | undefined): Promise<void> {
    if (!r2Key) return;
    await this.bucket.delete(r2Key);
  }

  async streamObject(
    r2Key: string,
    rangeHeader: string | undefined,
    options: {
      downloadFilename?: string;
      contentTypeFallback: string;
    }
  ): Promise<Response> {
    const baseHeaders = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Accept-Ranges": "bytes",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    });

    if (rangeHeader) {
      const head = await this.bucket.head(r2Key);
      if (!head) {
        return Response.json({ error: "File not found" }, { status: 404, headers: baseHeaders });
      }
      const parsed = parseSingleByteRange(rangeHeader, head.size);
      if (parsed === "unsatisfiable") {
        baseHeaders.set("Content-Range", `bytes */${head.size}`);
        return new Response(null, { status: 416, headers: baseHeaders });
      }
      if (parsed) {
        const rangedObj = await this.bucket.get(r2Key, { range: parsed });
        if (!rangedObj) {
          return Response.json({ error: "File not found" }, { status: 404, headers: baseHeaders });
        }
        const contentType =
          rangedObj.httpMetadata?.contentType ?? options.contentTypeFallback;
        baseHeaders.set("Content-Type", contentType);
        baseHeaders.set("Content-Length", String(parsed.length));
        baseHeaders.set(
          "Content-Range",
          `bytes ${parsed.offset}-${parsed.offset + parsed.length - 1}/${head.size}`
        );
        baseHeaders.set("Content-Disposition", buildDisposition(options.downloadFilename));
        return new Response(rangedObj.body, { status: 206, headers: baseHeaders });
      }
    }

    const obj = await this.bucket.get(r2Key);
    if (!obj) {
      return Response.json({ error: "File not found" }, { status: 404, headers: baseHeaders });
    }

    const contentType = obj.httpMetadata?.contentType ?? options.contentTypeFallback;
    baseHeaders.set("Content-Type", contentType);
    baseHeaders.set("Content-Length", String(obj.size));
    baseHeaders.set("Content-Disposition", buildDisposition(options.downloadFilename));

    return new Response(obj.body, { status: 200, headers: baseHeaders });
  }
}

function buildDisposition(downloadFilename?: string): string {
  if (!downloadFilename) return "inline";
  const safe = downloadFilename.replace(/[^A-Za-z0-9._-]/g, "_");
  return `attachment; filename="${safe}"`;
}
