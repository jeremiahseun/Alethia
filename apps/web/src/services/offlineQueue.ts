import { del, get, set } from "idb-keyval";

export interface DraftAnswerRecord {
  assessmentId: string;
  questionId: number;
  answer: string;
  offsetSec?: number;
  updatedAtIso: string;
}

function draftStorageKey(assessmentId: string): string {
  return `alethia:kiosk-draft:${assessmentId}`;
}

/**
 * Persists a single kiosk answer draft into IndexedDB for offline resilience.
 */
export async function saveDraftAnswer(
  assessmentId: string,
  record: DraftAnswerRecord
): Promise<void> {
  try {
    const existing = await loadDraftAnswers(assessmentId);
    const next: Record<number, DraftAnswerRecord> = {
      ...existing,
      [record.questionId]: record,
    };
    await set(draftStorageKey(assessmentId), next);
  } catch {
    // Ignore storage quota or private-browsing IndexedDB restrictions
  }
}

/**
 * Loads all locally buffered answer drafts for an assessment from IndexedDB.
 */
export async function loadDraftAnswers(
  assessmentId: string
): Promise<Record<number, DraftAnswerRecord>> {
  try {
    const stored = await get<Record<number, DraftAnswerRecord>>(
      draftStorageKey(assessmentId)
    );
    return stored ?? {};
  } catch {
    return {};
  }
}

/**
 * Clears all locally buffered answer drafts for an assessment after submission.
 */
export async function clearDraftAnswers(assessmentId: string): Promise<void> {
  try {
    await del(draftStorageKey(assessmentId));
  } catch {
    // Ignore storage cleanup errors
  }
}
