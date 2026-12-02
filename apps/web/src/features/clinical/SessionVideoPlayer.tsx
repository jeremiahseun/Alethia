import type { TimelineEvent } from "@alethia/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface SessionVideoPlayerProps {
  videoUrl: string | null;
  durationSec: number | null;
  centerName: string;
  timelineEvents: TimelineEvent[];
}

const SPEED_OPTIONS = [1, 1.5, 2] as const;
type VideoSpeed = (typeof SPEED_OPTIONS)[number];

function formatMmSs(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "00:00";
  const rounded = Math.floor(totalSeconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function SessionVideoPlayer({
  videoUrl,
  durationSec,
  centerName,
  timelineEvents,
}: SessionVideoPlayerProps): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [loadedDuration, setLoadedDuration] = useState<number>(durationSec ?? 0);
  const [speed, setSpeed] = useState<VideoSpeed>(1);
  const [hasError, setHasError] = useState(false);

  const effectiveDuration = useMemo(() => {
    if (loadedDuration > 0) return loadedDuration;
    if (durationSec && durationSec > 0) return durationSec;
    const maxEvent = timelineEvents.reduce(
      (max, ev) => Math.max(max, ev.offsetSec),
      0
    );
    return maxEvent > 0 ? maxEvent + 30 : 0;
  }, [loadedDuration, durationSec, timelineEvents]);

  const sortedEvents = useMemo(
    () => [...timelineEvents].sort((a, b) => a.offsetSec - b.offsetSec),
    [timelineEvents]
  );

  useEffect(() => {
    const video = videoRef.current;
    setIsPlaying(false);
    setCurrentTime(0);
    setLoadedDuration(durationSec ?? 0);
    setHasError(false);
    if (video) {
      video.pause();
      video.currentTime = 0;
      video.playbackRate = speed;
    }
  }, [videoUrl, durationSec]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed]);

  const togglePlay = useCallback(async (): Promise<void> => {
    const video = videoRef.current;
    if (!video || !videoUrl || hasError) return;
    if (video.paused) {
      try {
        video.playbackRate = speed;
        await video.play();
      } catch {
        setHasError(true);
      }
    } else {
      video.pause();
    }
  }, [videoUrl, hasError, speed]);

  const seekTo = useCallback(
    async (targetSec: number, autoPlay = false): Promise<void> => {
      const video = videoRef.current;
      const clamped =
        effectiveDuration > 0
          ? Math.min(Math.max(0, targetSec), effectiveDuration)
          : Math.max(0, targetSec);
      setCurrentTime(clamped);
      if (video && videoUrl && !hasError) {
        video.currentTime = clamped;
        if (autoPlay && video.paused) {
          try {
            video.playbackRate = speed;
            await video.play();
          } catch {
            // Ignore autoplay restriction errors
          }
        }
      }
    },
    [effectiveDuration, videoUrl, hasError, speed]
  );

  const activeEventIndex = useMemo(() => {
    if (sortedEvents.length === 0) return -1;
    let match = 0;
    for (let i = 0; i < sortedEvents.length; i++) {
      const ev = sortedEvents[i];
      if (ev && ev.offsetSec <= currentTime + 0.5) {
        match = i;
      }
    }
    return match;
  }, [sortedEvents, currentTime]);

  const activeLabel =
    activeEventIndex >= 0
      ? sortedEvents[activeEventIndex]?.label ?? "Session start"
      : "Whole session";

  const progressPct =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100))
      : 0;

  return (
    <section
      aria-label="Session video"
      className="flex flex-col gap-3.5 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-[18px] font-bold">Session video</h2>
        <span className="text-[14px] text-[var(--ink-2)]">
          Whole session · {formatMmSs(effectiveDuration)} · {centerName} webcam
        </span>
      </div>

      <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[6px] bg-[#2A2D31]">
        {videoUrl && !hasError ? (
          <video
            ref={videoRef}
            src={videoUrl}
            preload="metadata"
            playsInline
            controlsList="nodownload noplaybackrate"
            disablePictureInPicture
            onContextMenu={(e) => e.preventDefault()}
            onLoadedMetadata={() => {
              const v = videoRef.current;
              if (v && Number.isFinite(v.duration) && v.duration > 0) {
                setLoadedDuration(v.duration);
              }
            }}
            onTimeUpdate={() => {
              const v = videoRef.current;
              if (v) setCurrentTime(v.currentTime);
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() => {
              setIsPlaying(false);
              setHasError(true);
            }}
            onClick={() => void togglePlay()}
            className="h-full w-full cursor-pointer object-contain"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 px-6 text-center text-white/80">
            <div className="h-24 w-20 rounded-t-full bg-[#4A4E53]" />
            <p className="m-0 text-[14px]">
              {hasError
                ? "Video stream could not be loaded."
                : "No session video was uploaded for this assessment."}
            </p>
          </div>
        )}

        <span className="pointer-events-none absolute top-3 left-3 rounded-[4px] bg-black/60 px-2.5 py-1 text-[14px] text-white">
          On screen: {activeLabel}
        </span>

        {videoUrl && !hasError ? (
          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label={isPlaying ? "Pause session video" : "Play session video"}
            className={`absolute flex h-[72px] w-[72px] cursor-pointer items-center justify-center rounded-full border-0 bg-white/90 text-[var(--ink)] transition-opacity hover:bg-white ${
              isPlaying ? "opacity-0 hover:opacity-100 focus-visible:opacity-100" : "opacity-100"
            }`}
          >
            {isPlaying ? (
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect x="6" y="4" width="4" height="16" />
                <rect x="14" y="4" width="4" height="16" />
              </svg>
            ) : (
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M7 4v16l13-8z" />
              </svg>
            )}
          </button>
        ) : null}
      </div>

      <div>
        <div className="relative h-7">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-[11px] h-1.5 overflow-hidden rounded-full bg-[var(--line-subtle)]"
          >
            <div
              className="h-full rounded-full bg-[var(--action)] transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {effectiveDuration > 0
            ? sortedEvents.map((ev, i) => {
                const leftPct = Math.min(
                  99,
                  Math.max(0, (ev.offsetSec / effectiveDuration) * 100)
                );
                return (
                  <span
                    key={`${ev.offsetSec}-${ev.label}-${i}`}
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 h-5 w-1 rounded-[2px]"
                    style={{
                      left: `${leftPct.toFixed(1)}%`,
                      backgroundColor:
                        ev.kind === "flagged" ? "#962F1D" : "#2B4596",
                    }}
                  />
                );
              })
            : null}

          <input
            type="range"
            aria-label="Seek session video"
            min={0}
            max={effectiveDuration > 0 ? effectiveDuration : 0}
            step={0.5}
            value={Math.min(currentTime, effectiveDuration || 0)}
            disabled={!videoUrl || hasError || effectiveDuration <= 0}
            onChange={(e) => void seekTo(Number(e.target.value), false)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
        </div>

        <div className="font-mono-code flex justify-between text-[13px] text-[var(--ink-2)]">
          <span>{formatMmSs(currentTime)}</span>
          <span>{formatMmSs(effectiveDuration)}</span>
        </div>
      </div>

      {sortedEvents.length > 0 ? (
        <div
          role="group"
          aria-label="Jump to"
          className="flex flex-wrap gap-2"
        >
          {sortedEvents.map((ev, idx) => {
            const isActive = idx === activeEventIndex;
            return (
              <button
                key={`${ev.offsetSec}-${ev.label}-${idx}`}
                type="button"
                aria-pressed={isActive}
                onClick={() => void seekTo(ev.offsetSec, true)}
                className={`min-h-[40px] cursor-pointer rounded-[6px] px-3 text-[14px] font-medium text-[var(--ink)] ${
                  isActive
                    ? "border-2 border-[var(--action)] bg-[var(--action-tint)]"
                    : "border border-[var(--field-border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"
                }`}
              >
                <span className="font-mono-code text-[var(--ink-2)]">
                  {formatMmSs(ev.offsetSec)}
                </span>{" "}
                {ev.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[14px] text-[var(--ink-2)]">
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[#962F1D]"
            />
            flagged answer
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[var(--action)]"
            />
            section start
          </span>
        </span>

        <label className="flex items-center gap-1.5">
          Speed
          <select
            aria-label="Session video playback speed"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value) as VideoSpeed)}
            className="h-9 cursor-pointer rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-2 text-[13px] font-medium text-[var(--ink)]"
          >
            {SPEED_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}×
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="m-0 text-[13px] text-[var(--ink-2)]">
        Streams only, no download. Each viewing is written to the audit log.
      </p>
    </section>
  );
}
