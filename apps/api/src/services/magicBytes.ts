export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_VOICE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

export type MediaKind = "photo" | "voice" | "video";

export interface ValidatedMedia {
  mimeType: string;
  ext: string;
  byteSize: number;
}

export class MagicByteValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "MagicByteValidationError";
  }
}

function isJpeg(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

function isWebm(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

function isMp4OrM4a(bytes: Uint8Array): boolean {
  // ISO Base Media File Format: size (4 bytes) + "ftyp" (0x66 0x74 0x79 0x70)
  return (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  );
}

export function validateMagicBytes(
  bytes: Uint8Array,
  kind: MediaKind
): ValidatedMedia {
  if (bytes.byteLength === 0) {
    throw new MagicByteValidationError("Uploaded file is empty.");
  }

  if (kind === "photo") {
    if (bytes.byteLength > MAX_PHOTO_BYTES) {
      throw new MagicByteValidationError("Photo exceeds 5 MB maximum size.");
    }
    if (!isJpeg(bytes)) {
      throw new MagicByteValidationError(
        "Invalid image signature. Only genuine JPEG photos are accepted."
      );
    }
    return {
      mimeType: "image/jpeg",
      ext: "jpg",
      byteSize: bytes.byteLength,
    };
  }

  if (kind === "voice") {
    if (bytes.byteLength > MAX_VOICE_BYTES) {
      throw new MagicByteValidationError("Voice recording exceeds 10 MB maximum size.");
    }
    if (isWebm(bytes)) {
      return { mimeType: "audio/webm", ext: "webm", byteSize: bytes.byteLength };
    }
    if (isMp4OrM4a(bytes)) {
      return { mimeType: "audio/mp4", ext: "m4a", byteSize: bytes.byteLength };
    }
    throw new MagicByteValidationError(
      "Invalid audio signature. Only WebM or MP4/M4A recordings are accepted."
    );
  }

  if (bytes.byteLength > MAX_VIDEO_BYTES) {
    throw new MagicByteValidationError("Session video exceeds 50 MB maximum size.");
  }
  if (isWebm(bytes)) {
    return { mimeType: "video/webm", ext: "webm", byteSize: bytes.byteLength };
  }
  if (isMp4OrM4a(bytes)) {
    return { mimeType: "video/mp4", ext: "mp4", byteSize: bytes.byteLength };
  }
  throw new MagicByteValidationError(
    "Invalid video signature. Only WebM or MP4 recordings are accepted."
  );
}
