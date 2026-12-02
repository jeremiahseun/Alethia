import { useCallback, useEffect, useRef, useState } from "react";
import type { StationVoicePrompt } from "./stationApi";
import { formatMmSs, pickSupportedAudioMime } from "./stationMedia";

export interface KioskVoiceStepProps {
  voicePrompts: StationVoicePrompt[];
  currentIndex: number;
  stream: MediaStream | null;
  savedPromptIds: ReadonlySet<number>;
  isUploading: boolean;
  isSubmittingAssessment: boolean;
  errorMessage: string | null;
  onSaveVoice: (params: {
    promptId: number;
    blob: Blob;
    ext: string;
    durationSec: number;
  }) => Promise<boolean>;
  onAdvanceWithoutReupload: () => void;
  onBack: () => void;
  onRecorderFailure: (message: string) => void;
}

type VoicePhase = "idle" | "recording" | "recorded";

const WAVE_WEIGHTS = [
  0.35, 0.55, 0.85, 1, 0.72, 0.92, 0.62, 0.45, 0.35, 0.28, 0.25, 0.25,
] as const;

export function KioskVoiceStep({
  voicePrompts,
  currentIndex,
  stream,
  savedPromptIds,
  isUploading,
  isSubmittingAssessment,
  errorMessage,
  onSaveVoice,
  onAdvanceWithoutReupload,
  onBack,
  onRecorderFailure,
}: KioskVoiceStepProps): React.JSX.Element {
  const prompt = voicePrompts[currentIndex];
  const promptId = prompt?.id ?? -1;

  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recordedDurationSec, setRecordedDurationSec] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedExt, setRecordedExt] = useState("webm");
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [waveHeights, setWaveHeights] = useState<number[]>(
    Array.from({ length: 12 }, () => 10)
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioElRef = useRef<HTMLAudioElement>(null);
  const startedAtMsRef = useRef<number>(0);

  const cleanupRecordingResources = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors during teardown
      }
    }
    recorderRef.current = null;
  }, []);

  const revokePlaybackUrl = useCallback((): void => {
    setPlaybackUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  // Reset state cleanly when moving between voice prompts
  useEffect(() => {
    cleanupRecordingResources();
    if (audioElRef.current) {
      audioElRef.current.pause();
    }
    setIsPlaying(false);
    setPhase("idle");
    setElapsedSec(0);
    setRecordedDurationSec(0);
    setRecordedBlob(null);
    setLocalError(null);
    revokePlaybackUrl();
  }, [promptId, cleanupRecordingResources, revokePlaybackUrl]);

  // Revoke object URL and stop timers/recorders on unmount
  useEffect(() => {
    return () => {
      cleanupRecordingResources();
      setPlaybackUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [cleanupRecordingResources]);

  function startWaveformMonitor(audioStream: MediaStream): void {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(audioStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.68;
      source.connect(analyser);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const tick = (): void => {
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        const limit = Math.min(bins.length, 14);
        for (let i = 0; i < limit; i++) {
          sum += bins[i] ?? 0;
        }
        const avg = limit > 0 ? sum / limit / 255 : 0;

        setWaveHeights(
          WAVE_WEIGHTS.map((weight, idx) => {
            const binVal = (bins[idx + 1] ?? 0) / 255;
            const combined = Math.max(avg, binVal) * weight;
            return Math.round(Math.min(60, Math.max(8, 8 + combined * 78)));
          })
        );

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    } catch {
      // Leave waveform static if Web Audio fails
    }
  }

  function handleStartRecording(): void {
    setLocalError(null);
    if (!stream || stream.getAudioTracks().length === 0) {
      onRecorderFailure("Headset microphone stream is unavailable.");
      return;
    }

    const mime = pickSupportedAudioMime();
    if (!mime) {
      onRecorderFailure("Voice recording is not supported in this browser.");
      return;
    }

    revokePlaybackUrl();
    setRecordedBlob(null);
    setElapsedSec(0);
    setIsPlaying(false);

    try {
      const audioOnlyStream = new MediaStream(stream.getAudioTracks());
      const recorder = mime.mimeType
        ? new MediaRecorder(audioOnlyStream, { mimeType: mime.mimeType })
        : new MediaRecorder(audioOnlyStream);

      chunksRef.current = [];
      recorderRef.current = recorder;
      startedAtMsRef.current = Date.now();
      setRecordedExt(mime.ext);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const blobType =
          recorder.mimeType || mime.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: blobType });
        chunksRef.current = [];

        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        if (audioCtxRef.current) {
          void audioCtxRef.current.close().catch(() => undefined);
          audioCtxRef.current = null;
        }

        const totalSec = Math.max(
          1,
          Math.round((Date.now() - startedAtMsRef.current) / 1000)
        );
        setRecordedDurationSec(totalSec);

        if (blob.size === 0) {
          setPhase("idle");
          setLocalError("Nothing was recorded. Please speak and try again.");
          return;
        }

        const nextUrl = URL.createObjectURL(blob);
        setPlaybackUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
        setRecordedBlob(blob);
        setPhase("recorded");
      };

      recorder.onerror = () => {
        cleanupRecordingResources();
        setPhase("idle");
        onRecorderFailure("Microphone recording stopped unexpectedly.");
      };

      recorder.start(250);
      setPhase("recording");
      startWaveformMonitor(audioOnlyStream);

      timerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAtMsRef.current) / 1000);
        setElapsedSec(sec);
      }, 250);
    } catch {
      cleanupRecordingResources();
      setPhase("idle");
      onRecorderFailure("Unable to start microphone recording.");
    }
  }

  function handleStopRecording(): void {
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") return;
    try {
      rec.stop();
    } catch {
      cleanupRecordingResources();
      setPhase("idle");
    }
  }

  function handleRecordAgain(): void {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setRecordedBlob(null);
    setRecordedDurationSec(0);
    setLocalError(null);
    revokePlaybackUrl();
    setPhase("idle");
  }

  function handleTogglePlayback(): void {
    const el = audioElRef.current;
    if (!el || !playbackUrl) return;
    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
      return;
    }
    void el
      .play()
      .then(() => setIsPlaying(true))
      .catch(() => {
        setLocalError("Unable to play recording in this browser.");
      });
  }

  async function handleSaveAndContinue(): Promise<void> {
    if (!prompt || isBusy) return;
    if (recordedBlob) {
      await onSaveVoice({
        promptId: prompt.id,
        blob: recordedBlob,
        ext: recordedExt,
        durationSec: recordedDurationSec,
      });
      return;
    }
    if (savedPromptIds.has(prompt.id)) {
      onAdvanceWithoutReupload();
    }
  }

  if (!prompt) {
    return (
      <div className="rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-10 text-[20px] text-[#4D5257]">
        Loading spoken prompts…
      </div>
    );
  }

  const isBusy = isUploading || isSubmittingAssessment;
  const alreadySaved = savedPromptIds.has(prompt.id);
  const canProceed =
    (phase === "recorded" && recordedBlob !== null) ||
    (phase === "idle" && alreadySaved);
  const displayError = localError ?? errorMessage;

  return (
    <div className="flex w-full max-w-[860px] flex-col gap-6">
      <p className="m-0 text-[19px] font-semibold text-[#1A1C1E]">
        Spoken answer {currentIndex + 1} of {voicePrompts.length}
      </p>

      <section className="flex flex-col gap-7 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] px-8 py-8 sm:px-11 sm:py-10">
        <p className="m-0 text-[28px] font-semibold leading-[1.35] text-[#1A1C1E] sm:text-[32px]">
          {prompt.prompt}
        </p>

        <p className="-mt-4 mb-0 text-[18px] text-[#4D5257]">
          Speak naturally into the headset. Anything from 10 to 45 seconds is
          fine.
        </p>

        <div className="flex flex-wrap items-center gap-6 rounded-[8px] bg-[#F5F3EE] p-6 sm:gap-7">
          {phase === "idle" ? (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleStartRecording}
                aria-label="Start recording"
                className="flex h-[88px] w-[88px] shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-[#2B4596] text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
                  <path d="M12 19v3" />
                </svg>
              </button>

              <div className="min-w-[220px] flex-1">
                <p className="m-0 text-[20px] font-bold text-[#1A1C1E]">
                  Press the button to start speaking
                </p>
                <p className="mt-1.5 mb-0 text-[17px] text-[#4D5257]">
                  {alreadySaved
                    ? "Previously saved. You can continue, or press to record a new answer."
                    : "When you finish speaking, press the square stop button."}
                </p>
              </div>
            </>
          ) : null}

          {phase === "recording" ? (
            <>
              <button
                type="button"
                onClick={handleStopRecording}
                aria-label="Stop recording"
                className="flex h-[88px] w-[88px] shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-[#1A1C1E] hover:bg-[#2F3337]"
              >
                <span className="h-7 w-7 rounded-[4px] bg-[#FFFFFF]" />
              </button>

              <div className="min-w-[220px] flex-1">
                <p className="m-0 text-[20px] font-bold text-[#1A1C1E]">
                  Recording ·{" "}
                  <span className="font-mono-code">
                    {formatMmSs(elapsedSec)}
                  </span>
                </p>

                <div
                  aria-hidden="true"
                  className="mt-3 flex h-[60px] items-center gap-1.5"
                >
                  {waveHeights.map((heightPx, idx) => (
                    <span
                      key={idx}
                      style={{ height: `${heightPx}px` }}
                      className={`w-2 rounded-[4px] transition-[height] duration-75 ${
                        heightPx > 14 ? "bg-[#2B4596]" : "bg-[#9A9C9E]"
                      }`}
                    />
                  ))}
                </div>

                <p className="mt-1.5 mb-0 text-[15px] text-[#4D5257]">
                  The bars move when the microphone hears you.
                </p>
              </div>
            </>
          ) : null}

          {phase === "recorded" ? (
            <>
              {playbackUrl ? (
                <audio
                  ref={audioElRef}
                  src={playbackUrl}
                  onEnded={() => setIsPlaying(false)}
                  className="hidden"
                />
              ) : null}

              <button
                type="button"
                onClick={handleTogglePlayback}
                aria-label={isPlaying ? "Pause playback" : "Play back"}
                className="flex h-[88px] w-[88px] shrink-0 cursor-pointer items-center justify-center rounded-full border-2 border-[#2B4596] bg-[#FFFFFF] hover:bg-[#E8ECF7]"
              >
                {isPlaying ? (
                  <svg
                    width="28"
                    height="28"
                    viewBox="0 0 24 24"
                    fill="#2B4596"
                    aria-hidden="true"
                  >
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </svg>
                ) : (
                  <svg
                    width="30"
                    height="30"
                    viewBox="0 0 24 24"
                    fill="#2B4596"
                    aria-hidden="true"
                  >
                    <path d="M8 5v14l11-7z" />
                  </svg>
                )}
              </button>

              <div className="min-w-[200px] flex-1">
                <p className="m-0 text-[20px] font-bold text-[#1A1C1E]">
                  Recorded ·{" "}
                  <span className="font-mono-code">
                    {formatMmSs(recordedDurationSec)}
                  </span>
                </p>
                <p className="mt-1.5 mb-0 text-[17px] text-[#4D5257]">
                  Play it back if you like, or record again.
                </p>
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={handleRecordAgain}
                className="inline-flex h-[56px] cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-7 text-[20px] font-semibold text-[#1A1C1E] hover:bg-[#FAF9F6] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Record again
              </button>
            </>
          ) : null}
        </div>
      </section>

      {displayError ? (
        <p
          role="alert"
          className="m-0 rounded-[6px] border border-[#B83A2F] bg-[#F7E4DE] px-4 py-3 text-[17px] font-medium text-[#962F1D]"
        >
          {displayError}
        </p>
      ) : null}

      <div className="flex justify-between gap-4">
        <button
          type="button"
          disabled={phase === "recording" || isBusy}
          onClick={onBack}
          className="inline-flex h-[64px] cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-8 text-[20px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Back
        </button>

        <button
          type="button"
          disabled={!canProceed || isBusy}
          onClick={() => void handleSaveAndContinue()}
          className="inline-flex h-[64px] min-w-[200px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isSubmittingAssessment
            ? "Submitting assessment…"
            : isUploading
              ? "Saving recording…"
              : "Save and continue"}
        </button>
      </div>
    </div>
  );
}
