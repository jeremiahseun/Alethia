import { useCallback, useEffect, useRef, useState } from "react";

export interface VoicePlayerProps {
  src: string;
  label?: string;
  durationLabel?: string;
  onError?: (message: string) => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5] as const;
type PlaybackSpeed = (typeof SPEED_OPTIONS)[number];

function formatDurationSeconds(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return "0:00";
  const rounded = Math.floor(totalSec);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function VoicePlayer({
  src,
  label = "Voice recording",
  durationLabel,
  onError,
}: VoicePlayerProps): React.JSX.Element {
  const audioRef = useRef<HTMLAudioElement>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [hasError, setHasError] = useState(false);

  // Reset state and cleanly attach/detach audio event listeners on src changes
  useEffect(() => {
    const audio = audioRef.current;
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setHasError(false);

    if (!audio) return;

    audio.pause();
    audio.currentTime = 0;

    const handleLoadedMetadata = (): void => {
      if (Number.isFinite(audio.duration)) {
        setDuration(audio.duration);
      }
      audio.playbackRate = speed;
    };

    const handleTimeUpdate = (): void => {
      setCurrentTime(audio.currentTime);
    };

    const handlePlay = (): void => {
      setIsPlaying(true);
    };

    const handlePause = (): void => {
      setIsPlaying(false);
    };

    const handleEnded = (): void => {
      setIsPlaying(false);
      setCurrentTime(audio.duration || 0);
    };

    const handleError = (): void => {
      setIsPlaying(false);
      setHasError(true);
      onErrorRef.current?.("Audio recording could not be loaded.");
    };

    audio.addEventListener("loadedmetadata", handleLoadedMetadata);
    audio.addEventListener("timeupdate", handleTimeUpdate);
    audio.addEventListener("play", handlePlay);
    audio.addEventListener("pause", handlePause);
    audio.addEventListener("ended", handleEnded);
    audio.addEventListener("error", handleError);

    return () => {
      audio.pause();
      audio.removeEventListener("loadedmetadata", handleLoadedMetadata);
      audio.removeEventListener("timeupdate", handleTimeUpdate);
      audio.removeEventListener("play", handlePlay);
      audio.removeEventListener("pause", handlePause);
      audio.removeEventListener("ended", handleEnded);
      audio.removeEventListener("error", handleError);
    };
  }, [src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = speed;
    }
  }, [speed]);

  const togglePlayback = useCallback(async (): Promise<void> => {
    const audio = audioRef.current;
    if (!audio || hasError) return;

    if (audio.paused) {
      try {
        audio.playbackRate = speed;
        await audio.play();
      } catch {
        setHasError(true);
        onErrorRef.current?.("Audio playback failed.");
      }
    } else {
      audio.pause();
    }
  }, [hasError, speed]);

  const handleSeek = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      const audio = audioRef.current;
      if (!audio || duration <= 0) return;
      const nextTime = Number(event.target.value);
      audio.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [duration]
  );

  const handleSpeedChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>): void => {
      const next = Number(event.target.value) as PlaybackSpeed;
      if (SPEED_OPTIONS.includes(next)) {
        setSpeed(next);
      }
    },
    []
  );

  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const displayedDuration =
    duration > 0
      ? formatDurationSeconds(duration)
      : (durationLabel ?? "0:00");

  return (
    <div className="flex flex-col gap-1.5">
      <audio ref={audioRef} src={src} preload="metadata" />

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void togglePlayback()}
          disabled={hasError}
          aria-label={isPlaying ? `Pause ${label}` : `Play ${label}`}
          className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--field-border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isPlaying ? (
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <rect x="6" y="4" width="4" height="16" />
              <rect x="14" y="4" width="4" height="16" />
            </svg>
          ) : (
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M7 4v16l13-8z" />
            </svg>
          )}
        </button>

        <div className="relative flex flex-1 items-center">
          <div
            aria-hidden="true"
            className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--line-subtle)]"
          >
            <div
              className="h-full bg-[var(--action)] transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            aria-label={`Seek ${label}`}
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.1}
            value={Math.min(currentTime, duration || 0)}
            disabled={duration <= 0 || hasError}
            onChange={handleSeek}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
        </div>

        <span className="font-mono-code shrink-0 text-[13px] text-[var(--ink-2)]">
          {isPlaying || currentTime > 0
            ? `${formatDurationSeconds(currentTime)} / ${displayedDuration}`
            : displayedDuration}
        </span>

        <select
          aria-label={`Playback speed for ${label}`}
          value={speed}
          onChange={handleSpeedChange}
          className="h-9 cursor-pointer rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-2 text-[13px] font-medium text-[var(--ink)]"
        >
          {SPEED_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt}×
            </option>
          ))}
        </select>
      </div>

      {hasError ? (
        <p role="alert" className="m-0 text-[13px] text-[#962F1D]">
          Unable to load this voice recording.
        </p>
      ) : null}
    </div>
  );
}
