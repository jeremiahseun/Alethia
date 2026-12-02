import { create } from "zustand";

export type StationLanguage = "en" | "pcm" | "yo" | "ha" | "ig";

export type KioskStep =
  | "pin"
  | "identity"
  | "consent"
  | "questions"
  | "voice"
  | "done";

export interface StationState {
  centerName: string | null;
  workstationLabel: string | null;
  assessmentId: string | null;
  language: StationLanguage;
  step: KioskStep;
  isOnline: boolean;
  setWorkstationInfo: (centerName: string, workstationLabel: string) => void;
  setAssessmentId: (assessmentId: string | null) => void;
  setLanguage: (language: StationLanguage) => void;
  setStep: (step: KioskStep) => void;
  setOnline: (isOnline: boolean) => void;
  resetSession: () => void;
}

export const useStationStore = create<StationState>((set) => ({
  centerName: null,
  workstationLabel: null,
  assessmentId: null,
  language: "en",
  step: "pin",
  isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  setWorkstationInfo: (centerName, workstationLabel) =>
    set({ centerName, workstationLabel }),
  setAssessmentId: (assessmentId) => set({ assessmentId }),
  setLanguage: (language) => set({ language }),
  setStep: (step) => set({ step }),
  setOnline: (isOnline) => set({ isOnline }),
  resetSession: () =>
    set({
      assessmentId: null,
      language: "en",
      step: "pin",
    }),
}));
