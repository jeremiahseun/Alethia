export interface MimeSelection {
  mimeType: string;
  ext: string;
}

const VIDEO_CANDIDATES: readonly MimeSelection[] = [
  { mimeType: "video/webm;codecs=vp9,opus", ext: "webm" },
  { mimeType: "video/webm;codecs=vp8,opus", ext: "webm" },
  { mimeType: "video/webm", ext: "webm" },
  { mimeType: "video/mp4", ext: "mp4" },
];

const AUDIO_CANDIDATES: readonly MimeSelection[] = [
  { mimeType: "audio/webm;codecs=opus", ext: "webm" },
  { mimeType: "audio/webm", ext: "webm" },
  { mimeType: "audio/mp4", ext: "mp4" },
];

/** Selects the best supported video MediaRecorder MIME type with Safari MP4 fallback. */
export function pickSupportedVideoMime(): MimeSelection | null {
  if (typeof MediaRecorder === "undefined") return null;
  if (typeof MediaRecorder.isTypeSupported !== "function") {
    return { mimeType: "", ext: "webm" };
  }
  for (const candidate of VIDEO_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }
  return null;
}

/** Selects the best supported audio MediaRecorder MIME type with Safari MP4 fallback. */
export function pickSupportedAudioMime(): MimeSelection | null {
  if (typeof MediaRecorder === "undefined") return null;
  if (typeof MediaRecorder.isTypeSupported !== "function") {
    return { mimeType: "", ext: "webm" };
  }
  for (const candidate of AUDIO_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }
  return null;
}

/** Stops every track on a MediaStream cleanly. */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors
    }
  }
}

/** Captures a JPEG snapshot from a live HTMLVideoElement via an offscreen canvas. */
export async function captureVideoSnapshotAsJpeg(
  video: HTMLVideoElement
): Promise<Blob> {
  const width = video.videoWidth || 640;
  const height = video.videoHeight || 480;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to initialize camera snapshot canvas.");
  }

  ctx.drawImage(video, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Camera snapshot produced an empty image."));
          return;
        }
        resolve(blob);
      },
      "image/jpeg",
      0.9
    );
  });
}

/**
 * Plays a gentle two-tone synthetic chime using the Web Audio API (100% offline).
 */
export async function playSyntheticChime(): Promise<void> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (!AudioCtx) {
    throw new Error("Web Audio API is unavailable in this browser.");
  }

  const ctx = new AudioCtx();
  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const now = ctx.currentTime;
    const notes: Array<{ freq: number; start: number; duration: number }> = [
      { freq: 523.25, start: now, duration: 0.28 }, // C5
      { freq: 659.25, start: now + 0.16, duration: 0.42 }, // E5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, note.start);

      gain.gain.setValueAtTime(0.0001, note.start);
      gain.gain.exponentialRampToValueAtTime(0.18, note.start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(note.start);
      osc.stop(note.start + note.duration + 0.02);
    }

    await new Promise<void>((resolve) => {
      window.setTimeout(() => {
        void ctx.close().catch(() => undefined);
        resolve();
      }, 700);
    });
  } catch (err) {
    void ctx.close().catch(() => undefined);
    throw err;
  }
}

/** Formats elapsed seconds as MM:SS in tabular mono format. */
export function formatMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Classifies getUserMedia errors into Alethia station hardware alert codes.
 */
export function classifyMediaError(err: unknown): "CAM-02" | "MIC-01" {
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (msg.includes("microphone") || msg.includes("audio")) {
      return "MIC-01";
    }
  }
  return "CAM-02";
}
