import { useEffect, useRef, useState } from "react";
import type { StationOfficerSummary } from "./stationApi";
import { captureVideoSnapshotAsJpeg } from "./stationMedia";

export interface KioskIdentityStepProps {
  officer: StationOfficerSummary;
  stream: MediaStream | null;
  initialPhotoCaptured: boolean;
  isUploadingPhoto: boolean;
  isStarting: boolean;
  isReportingNotMe: boolean;
  errorMessage: string | null;
  onUploadPhoto: (jpegBlob: Blob) => Promise<boolean>;
  onConfirmAndStart: () => void;
  onReportNotMe: () => void;
}

export function KioskIdentityStep({
  officer,
  stream,
  initialPhotoCaptured,
  isUploadingPhoto,
  isStarting,
  isReportingNotMe,
  errorMessage,
  onUploadPhoto,
  onConfirmAndStart,
  onReportNotMe,
}: KioskIdentityStepProps): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoSaved, setPhotoSaved] = useState(initialPhotoCaptured);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);

  // Revoke any blob object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !stream || photoPreviewUrl) return;
    videoEl.srcObject = stream;
    return () => {
      videoEl.srcObject = null;
    };
  }, [stream, photoPreviewUrl]);

  async function handleTakePhoto(): Promise<void> {
    if (!videoRef.current || isCapturing || isUploadingPhoto) return;
    setLocalError(null);
    setIsCapturing(true);

    try {
      const jpegBlob = await captureVideoSnapshotAsJpeg(videoRef.current);
      const nextUrl = URL.createObjectURL(jpegBlob);
      const uploaded = await onUploadPhoto(jpegBlob);
      if (!uploaded) {
        URL.revokeObjectURL(nextUrl);
        return;
      }
      setPhotoPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setPhotoSaved(true);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : "Unable to capture photo. Please try again."
      );
    } finally {
      setIsCapturing(false);
    }
  }

  function handleRetake(): void {
    setLocalError(null);
    setPhotoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }

  const displayError = localError ?? errorMessage;
  const trackLabel =
    officer.assignmentTrack === "field"
      ? "Field operations"
      : "Desk assignment";

  return (
    <div className="flex w-full max-w-[1080px] flex-col items-stretch gap-8 lg:flex-row">
      <section className="flex flex-1 flex-col gap-6 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 lg:p-11">
        <h1 className="m-0 font-serif-display text-[36px] font-semibold text-[#1A1C1E] sm:text-[40px]">
          Is this you?
        </h1>

        <dl className="m-0 flex flex-col text-[22px]">
          <div className="border-b border-[#ECEAE4] py-3.5">
            <dt className="text-[16px] text-[#4D5257]">Name</dt>
            <dd className="mt-0.5 mb-0 ml-0 text-[28px] font-bold text-[#1A1C1E]">
              {officer.fullName}
            </dd>
          </div>
          <div className="border-b border-[#ECEAE4] py-3.5">
            <dt className="text-[16px] text-[#4D5257]">Rank</dt>
            <dd className="mt-0.5 mb-0 ml-0 text-[#1A1C1E]">{officer.rank}</dd>
          </div>
          <div className="border-b border-[#ECEAE4] py-3.5">
            <dt className="text-[16px] text-[#4D5257]">Service number</dt>
            <dd className="mt-0.5 mb-0 ml-0 font-mono-code text-[#1A1C1E]">
              {officer.serviceNumber}
            </dd>
          </div>
          <div className="py-3.5">
            <dt className="text-[16px] text-[#4D5257]">Assignment track</dt>
            <dd className="mt-0.5 mb-0 ml-0 text-[#1A1C1E]">{trackLabel}</dd>
          </div>
        </dl>

        <button
          type="button"
          disabled={isReportingNotMe || isStarting}
          onClick={onReportNotMe}
          className="mt-auto inline-flex h-[64px] cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-8 text-[20px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isReportingNotMe
            ? "Alerting desk staff…"
            : "This isn't me — get help"}
        </button>
      </section>

      <section className="flex w-full flex-col gap-5 rounded-[10px] border border-[#DEDAD1] bg-[#FFFFFF] p-8 lg:w-[480px] lg:shrink-0">
        <p className="m-0 text-[20px] font-semibold text-[#1A1C1E]">
          {photoPreviewUrl
            ? "Check your photo"
            : "Take a photo for your record"}
        </p>

        <div className="relative flex h-[300px] items-center justify-center overflow-hidden rounded-[8px] bg-[#2A2D31]">
          {photoPreviewUrl ? (
            <>
              <img
                src={photoPreviewUrl}
                alt="Your captured check-in photograph"
                className="h-full w-full -scale-x-100 object-cover"
              />
              <span className="pointer-events-none absolute inset-x-0 bottom-3.5 text-center text-[16px] font-medium text-[#E8ECF7] drop-shadow">
                Is your face clear and in focus?
              </span>
            </>
          ) : (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute h-[220px] w-[170px] rounded-full border-[3px] border-dashed border-[#E8ECF7]"
              />
              <span className="pointer-events-none absolute inset-x-0 bottom-3.5 text-center text-[16px] font-medium text-[#E8ECF7] drop-shadow">
                Fit your face inside the oval
              </span>
            </>
          )}
        </div>

        {displayError ? (
          <p
            role="alert"
            className="m-0 rounded-[6px] border border-[#B83A2F] bg-[#F7E4DE] px-4 py-2.5 text-[16px] font-medium text-[#962F1D]"
          >
            {displayError}
          </p>
        ) : null}

        {photoPreviewUrl ? (
          <div className="flex gap-3">
            <button
              type="button"
              disabled={isStarting || isUploadingPhoto}
              onClick={handleRetake}
              className="inline-flex h-[64px] flex-1 cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-6 text-[20px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Retake
            </button>
            <button
              type="button"
              disabled={isStarting}
              onClick={onConfirmAndStart}
              className="inline-flex h-[64px] flex-1 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-6 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isStarting ? "Starting…" : "Yes, it's me"}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              disabled={!stream || isCapturing || isUploadingPhoto}
              onClick={() => void handleTakePhoto()}
              className="inline-flex h-[64px] w-full cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[#2B4596] px-8 text-[20px] font-semibold text-[#FFFFFF] hover:bg-[#1F3473] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isCapturing || isUploadingPhoto
                ? "Saving photo…"
                : "Take photo"}
            </button>
            {photoSaved ? (
              <button
                type="button"
                disabled={isStarting}
                onClick={onConfirmAndStart}
                className="inline-flex h-[52px] w-full cursor-pointer items-center justify-center rounded-[6px] border border-[#9A9C9E] bg-[#FFFFFF] px-6 text-[18px] font-semibold text-[#1A1C1E] hover:bg-[#F5F3EE] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isStarting ? "Starting…" : "Continue with saved photo"}
              </button>
            ) : null}
          </div>
        )}

        <p className="m-0 text-[15px] text-[#4D5257]">
          The photo only goes to the reviewing clinician, to confirm who sat the
          test.
        </p>
      </section>
    </div>
  );
}
