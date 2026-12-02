import { useEffect, useRef, useState } from "react";
import type { HardwareAlertCode } from "./stationApi";
import {
  classifyMediaError,
  playSyntheticChime,
  stopMediaStream,
} from "./stationMedia";

export type MediaSetupPhase = "ask" | "test" | "error";

export interface KioskMediaSetupStepProps {
  stream: MediaStream | null;
  workstationLabel?: string | null;
  initialErrorCode?: HardwareAlertCode | null;
  onStreamAcquired: (stream: MediaStream) => void;
  onClearStream: () => void;
  onHardwareAlert: (code: HardwareAlertCode, message: string) => void;
  onContinue: () => void;
}

const ERROR_COPY: Record<
  HardwareAlertCode,
  { title: string; help: string; action: string; alertMessage: string }
> = {
  "CAM-02": {
    title: "The camera isn’t working",
    help: "The desk staff have been told and are on the way.",
    action: "Try again",
    alertMessage: "Workstation camera stream failed or permission was denied.",
  },
  "MIC-01": {
    title: "We can’t hear the microphone",
    help: "Check the headset is plugged in, or raise your hand.",
    action: "Try again",
    alertMessage: "Workstation headset microphone or audio check failed.",
  },
  "NET-03": {
    title: "This station lost its connection",
    help: "Trying to reconnect… The desk staff have been told.",
    action: "Try now",
    alertMessage: "Workstation reported network connectivity interruption.",
  },
};

const BAR_WEIGHTS = [0.45, 0.72, 1, 0.85, 0.62, 0.4] as const;

export function KioskMediaSetupStep({
  stream,
  workstationLabel,
  initialErrorCode = null,
  onStreamAcquired,
  onClearStream,
  onHardwareAlert,
  onContinue,
}: KioskMediaSetupStepProps): React.JSX.Element {
  const [phase, setPhase] = useState<MediaSetupPhase>(() => {
    if (initialErrorCode) return "error";
    return stream ? "test" : "ask";
  });
  const [errorCode, setErrorCode] = useState<HardwareAlertCode>(
    initialErrorCode ?? "CAM-02"
  );
  const [isRequesting, setIsRequesting] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [micHeard, setMicHeard] = useState(false);
  const [micLevels, setMicLevels] = useState<number[]>([10, 14, 18, 14, 12, 8]);
  const [chimeHeard, setChimeHeard] = useState<boolean | null>(null);
  const [isPlayingChime, setIsPlayingChime] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (initialErrorCode) {
      setErrorCode(initialErrorCode);
      setPhase("error");
    }
  }, [initialErrorCode]);

  useEffect(() => {
    if (phase !== "test" || !stream) return;

    const videoEl = videoRef.current;
    if (videoEl) {
      videoEl.srcObject = stream;
    }

    const videoTrack = stream.getVideoTracks()[0];
    setCameraReady(Boolean(videoTrack && videoTrack.readyState === "live"));

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;

    if (!AudioCtx) return;

    let rafId = 0;
    let audioCtx: AudioContext | null = null;

    try {
      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);

      const bins = new Uint8Array(analyser.frequencyBinCount);

      const tick = (): void => {
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        const count = Math.min(bins.length, 16);
        for (let i = 0; i < count; i++) {
          sum += bins[i] ?? 0;
        }
        const avg = count > 0 ? sum / count / 255 : 0;

        if (avg > 0.035) {
          setMicHeard(true);
        }

        const nextBars = BAR_WEIGHTS.map((weight, idx) => {
          const binVal = (bins[idx + 1] ?? 0) / 255;
          const level = Math.max(avg, binVal) * weight;
          return Math.round(Math.min(32, Math.max(8, 8 + level * 42)));
        });
        setMicLevels(nextBars);

        rafId = window.requestAnimationFrame(tick);
      };

      rafId = window.requestAnimationFrame(tick);
    } catch {
      // AudioContext unavailable; leave static meter bars
    }

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      if (videoEl) {
        videoEl.srcObject = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => undefined);
      }
    };
  }, [phase, stream]);

  function triggerError(code: HardwareAlertCode): void {
    const copy = ERROR_COPY[code];
    setErrorCode(code);
    setPhase("error");
    onHardwareAlert(code, copy.alertMessage);
  }

  async function requestMedia(): Promise<void> {
    if (isRequesting) return;
    setIsRequesting(true);
    setCameraReady(false);
    setMicHeard(false);
    setChimeHeard(null);

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera and microphone access is not supported here.");
      }

      if (stream) {
        stopMediaStream(stream);
        onClearStream();
      }

      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
      });

      const hasVideo = nextStream.getVideoTracks().length > 0;
      const hasAudio = nextStream.getAudioTracks().length > 0;

      if (!hasVideo) {
        stopMediaStream(nextStream);
        triggerError("CAM-02");
        return;
      }
      if (!hasAudio) {
        stopMediaStream(nextStream);
        triggerError("MIC-01");
        return;
      }

      onStreamAcquired(nextStream);
      setPhase("test");
    } catch (err) {
      const code = classifyMediaError(err);
      triggerError(code);
    } finally {
      setIsRequesting(false);
    }
  }

  async function handlePlayChime(): Promise<void> {
    if (isPlayingChime) return;
    setIsPlayingChime(true);
    try {
      await playSyntheticChime();
    } catch {
      // Ignore if audio playback blocked; user can click No
    } finally {
      setIsPlayingChime(false);
    }
  }

  if (phase === "error") {
    const copy = ERROR_COPY[errorCode];
    const stationCode = `${errorCode} · ${workstationLabel ?? "STATION"}`;

    return (
      <section className="flex w-full max-w-[720px] flex-col items-center gap-[18px] rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 text-center sm:p-[52px]">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#FBF0DC]">
          <svg
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#7A4F08"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5.5" />
            <path d="M12 16.5v.5" />
          </svg>
        </span>

        <h1 className="m-0 font-serif-display text-[36px] font-semibold leading-[1.15] text-[#1A1C1E] sm:text-[40px]">
          {copy.title}
        </h1>

        <p className="m-0 max-w-[560px] text-[21px] text-[#4D5257]">
          This isn&apos;t your fault, and nothing is lost. Your answers so far
          are saved.
        </p>

        <p
          role="status"
          className="m-0 rounded-[6px] bg-[#F5F3EE] px-[18px] py-3 text-[19px] font-semibold text-[#1A1C1E]"
        >
          {copy.help}
        </p>

        <button
          type="button"
          disabled={isRequesting}
          onClick={() => void requestMedia()}
          className="mt-1.5 inline-flex h-[64px] min-w-[280px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isRequesting ? "Checking…" : copy.action}
        </button>

        <p className="m-0 text-[15px] text-[#4D5257]">
          Code for the desk staff:{" "}
          <span className="font-mono-code text-[#1A1C1E]">{stationCode}</span>
        </p>
      </section>
    );
  }

  if (phase === "ask") {
    return (
      <section className="flex w-full max-w-[700px] flex-col items-center gap-5 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 text-center sm:p-[52px]">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#E8ECF7]">
          <svg
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#2B4596"
            strokeWidth="2"
            aria-hidden="true"
          >
            <rect x="3" y="7" width="13" height="10" rx="2" />
            <path d="M16 11l5-3v8l-5-3" />
          </svg>
        </span>

        <h1 className="m-0 font-serif-display text-[34px] font-semibold leading-[1.15] text-[#1A1C1E] sm:text-[38px]">
          This station needs your camera and microphone
        </h1>

        <p className="m-0 text-[20px] text-[#4D5257]">
          The camera records the session. The headset microphone records your
          spoken answers.
        </p>

        <button
          type="button"
          disabled={isRequesting}
          onClick={() => void requestMedia()}
          className="inline-flex h-[64px] w-full cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isRequesting ? "Requesting access…" : "Allow camera and microphone"}
        </button>

        <p className="m-0 text-[17px] text-[#4D5257]">
          If a box appears at the top of the screen, choose{" "}
          <strong className="text-[#1A1C1E]">Allow</strong>.
        </p>
      </section>
    );
  }

  const canContinue = chimeHeard === true && cameraReady;

  return (
    <div className="flex w-full max-w-[1100px] flex-col items-stretch gap-8 lg:flex-row">
      <section className="flex w-full flex-col gap-3.5 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-7 lg:w-[520px] lg:shrink-0">
        <h1 className="m-0 font-serif-display text-[34px] font-semibold text-[#1A1C1E]">
          Quick check
        </h1>

        <div className="relative flex h-[320px] items-center justify-center overflow-hidden rounded-[8px] bg-[#2A2D31]">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={() => setCameraReady(true)}
            className="h-full w-full -scale-x-100 object-cover"
          />
          {!cameraReady ? (
            <span className="absolute text-[16px] font-medium text-[#E8ECF7]">
              Starting camera preview…
            </span>
          ) : null}
        </div>

        <p className="m-0 text-[16px] text-[#4D5257]">
          You only see yourself during this check, not while you answer.
        </p>
      </section>

      <section className="flex flex-1 flex-col rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] px-8 py-7">
        <ul className="m-0 list-none p-0">
          <li className="flex items-center gap-4 border-t border-[#ECEAE4] py-[18px]">
            <div className="flex-1">
              <p className="m-0 text-[20px] font-bold text-[#1A1C1E]">Camera</p>
              <p className="mt-0.5 mb-0 text-[16px] text-[#4D5257]">
                {cameraReady
                  ? "We can see you clearly."
                  : "Connecting to camera…"}
              </p>
            </div>
            {cameraReady ? (
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#1E6B4E"
                strokeWidth="3"
                aria-label="Camera ready"
              >
                <path d="M5 12l5 5L20 7" />
              </svg>
            ) : null}
          </li>

          <li className="flex items-center gap-4 border-t border-[#ECEAE4] py-[18px]">
            <div className="flex-1">
              <p className="m-0 text-[20px] font-bold text-[#1A1C1E]">
                Microphone
              </p>
              <p className="mt-0.5 mb-0 text-[16px] text-[#4D5257]">
                Say “Good morning” into the headset.
              </p>
            </div>

            <span
              aria-hidden="true"
              className="flex h-8 items-center gap-1"
            >
              {micLevels.map((heightPx, idx) => (
                <span
                  key={idx}
                  style={{ height: `${heightPx}px` }}
                  className="w-1.5 rounded-[3px] bg-[#2B4596] transition-[height] duration-75"
                />
              ))}
            </span>

            {micHeard ? (
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#1E6B4E"
                strokeWidth="3"
                aria-label="Microphone working"
              >
                <path d="M5 12l5 5L20 7" />
              </svg>
            ) : null}
          </li>

          <li className="flex flex-wrap items-center gap-4 border-t border-[#ECEAE4] py-[18px]">
            <div className="min-w-[200px] flex-1">
              <p className="m-0 text-[20px] font-bold text-[#1A1C1E]">
                Headset sound
              </p>
              <p className="mt-0.5 mb-0 text-[16px] text-[#4D5257]">
                Press play. Did you hear a chime?
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Play test sound"
                disabled={isPlayingChime}
                onClick={() => void handlePlayChime()}
                className="flex h-14 w-14 cursor-pointer items-center justify-center rounded-full border border-[#9A9C9E] bg-[#FFFFFF] hover:bg-[#F5F3EE] disabled:opacity-60"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="#1A1C1E"
                  aria-hidden="true"
                >
                  <path d="M7 4v16l13-8z" />
                </svg>
              </button>

              <button
                type="button"
                aria-pressed={chimeHeard === true}
                onClick={() => setChimeHeard(true)}
                className={`inline-flex h-[56px] cursor-pointer items-center justify-center rounded-[6px] px-7 text-[20px] font-semibold text-[#1A1C1E] ${
                  chimeHeard === true
                    ? "border-2 border-[#2B4596] bg-[#E8ECF7]"
                    : "border border-[#9A9C9E] bg-[#FFFFFF] hover:bg-[#F5F3EE]"
                }`}
              >
                Yes
              </button>

              <button
                type="button"
                aria-pressed={chimeHeard === false}
                onClick={() => {
                  setChimeHeard(false);
                  triggerError("MIC-01");
                }}
                className="inline-flex h-[56px] cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-7 text-[20px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE]"
              >
                No
              </button>
            </div>
          </li>
        </ul>

        <button
          type="button"
          disabled={!canContinue}
          onClick={onContinue}
          className="mt-auto inline-flex h-[64px] w-full cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Everything works — continue
        </button>

        <button
          type="button"
          onClick={() => triggerError(cameraReady ? "MIC-01" : "CAM-02")}
          className="mt-3 cursor-pointer self-center border-0 bg-transparent p-1 text-[16px] font-medium text-[#2B4596] underline hover:text-[#1F3473]"
        >
          Something isn&apos;t working
        </button>
      </section>
    </div>
  );
}
