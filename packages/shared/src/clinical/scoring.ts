import {
  BASELINE_QUESTIONS,
  CONSISTENCY_PAIR_IDS,
  type ChoiceAnswer,
  type ClinicalQuestion,
} from "./questions";

export type RiskLevel = "low" | "moderate" | "high";
export type PriorityTier = "URGENT" | "ELEVATED" | "ROUTINE";

export interface RawAnswerInput {
  questionId: number;
  answer: string;
}

export interface ScoredAnswerItem {
  questionId: number;
  slotCode: string;
  domain: string;
  questionType: "choice" | "text";
  questionText: string;
  answer: string;
  direction: "positive" | "negative";
  riskLevel: RiskLevel;
  flagged: boolean;
  flagSummary: string | null;
}

export interface ContradictoryPairItem {
  pairGroup: string;
  questionA: {
    questionId: number;
    slotCode: string;
    text: string;
    answer: string;
  };
  questionB: {
    questionId: number;
    slotCode: string;
    text: string;
    answer: string;
  };
}

export interface AttentionItem {
  questionId: number;
  slotCode: string;
  answer: string;
  text: string;
  isCritical: boolean;
}

export interface ClinicalEvaluation {
  scoredAnswers: ScoredAnswerItem[];
  flaggedItems: ScoredAnswerItem[];
  needsAttention: AttentionItem[];
  contradictoryPairs: ContradictoryPairItem[];
  criticalTriggers: number[];
  highFlags: number;
  moderateFlags: number;
  totalScore: number;
  consistencyPct: number;
  tier: PriorityTier;
  flagSummary: string;
}

function isChoiceAnswer(value: string): value is ChoiceAnswer {
  return value === "Yes" || value === "Sometimes" || value === "No";
}

function scoreChoiceRisk(q: ClinicalQuestion, answer: ChoiceAnswer): RiskLevel {
  if (q.direction === "negative") {
    if (answer === "Yes") return "high";
    if (answer === "Sometimes") return "moderate";
    return "low";
  }
  if (answer === "No") return "high";
  if (answer === "Sometimes") return "moderate";
  return "low";
}

/**
 * Deterministic ID-keyed assessment evaluator.
 * Triages clinical review queues — NEVER issues automated fitness determinations.
 */
export function evaluateAssessment(
  rawAnswers: readonly RawAnswerInput[],
  questionCatalog: readonly ClinicalQuestion[] = BASELINE_QUESTIONS
): ClinicalEvaluation {
  const byId = new Map<number, ClinicalQuestion>(
    questionCatalog.map((q) => [q.id, q])
  );
  const answerById = new Map<number, string>();
  for (const raw of rawAnswers) {
    answerById.set(raw.questionId, raw.answer);
  }

  let highFlags = 0;
  let moderateFlags = 0;
  const scoredAnswers: ScoredAnswerItem[] = [];
  const flaggedItems: ScoredAnswerItem[] = [];
  const needsAttention: AttentionItem[] = [];
  const criticalTriggers: number[] = [];

  for (const q of questionCatalog) {
    const rawVal = answerById.get(q.id);
    if (rawVal === undefined) continue;

    if (q.questionType === "text") {
      scoredAnswers.push({
        questionId: q.id,
        slotCode: q.slotCode,
        domain: q.domain,
        questionType: "text",
        questionText: q.translations.en,
        answer: rawVal,
        direction: q.direction,
        riskLevel: "low",
        flagged: false,
        flagSummary: null,
      });
      continue;
    }

    const riskLevel: RiskLevel = isChoiceAnswer(rawVal)
      ? scoreChoiceRisk(q, rawVal)
      : "low";

    let flagSummary: string | null = null;
    if (riskLevel === "high") {
      highFlags++;
      flagSummary = q.riskFlagText?.high ?? "High-risk indicator reported";
    } else if (riskLevel === "moderate") {
      moderateFlags++;
      flagSummary = q.riskFlagText?.moderate ?? "Moderate-risk indicator noted";
    }

    const isCriticalMatch =
      q.isCritical && q.criticalAnswer !== null && rawVal === q.criticalAnswer;
    if (isCriticalMatch) {
      criticalTriggers.push(q.id);
    }

    if (isCriticalMatch || riskLevel === "high") {
      needsAttention.push({
        questionId: q.id,
        slotCode: q.slotCode,
        answer: rawVal,
        text: q.attentionText ?? q.riskFlagText?.high ?? q.translations.en,
        isCritical: isCriticalMatch,
      });
    }

    const item: ScoredAnswerItem = {
      questionId: q.id,
      slotCode: q.slotCode,
      domain: q.domain,
      questionType: "choice",
      questionText: q.translations.en,
      answer: rawVal,
      direction: q.direction,
      riskLevel,
      flagged: riskLevel !== "low",
      flagSummary,
    };
    scoredAnswers.push(item);
    if (item.flagged) {
      flaggedItems.push(item);
    }
  }

  // Paired consistency & direct contradiction detection keyed strictly by questionId
  let pairScoreTotal = 0;
  let evaluatedPairs = 0;
  const contradictoryPairs: ContradictoryPairItem[] = [];

  for (const [posId, negId] of CONSISTENCY_PAIR_IDS) {
    const qA = byId.get(posId);
    const qB = byId.get(negId);
    const ansA = answerById.get(posId);
    const ansB = answerById.get(negId);
    if (!qA || !qB || !ansA || !ansB) continue;

    evaluatedPairs++;
    if ((ansA === "Yes" && ansB === "No") || (ansA === "No" && ansB === "Yes")) {
      pairScoreTotal += 1.0;
    } else if (ansA === "Sometimes" || ansB === "Sometimes") {
      pairScoreTotal += 0.8;
    } else {
      // Direct contradiction: both Yes or both No on opposite-direction pair
      pairScoreTotal += 0.2;
      contradictoryPairs.push({
        pairGroup: qA.pairGroup ?? `pair_${posId}_${negId}`,
        questionA: {
          questionId: qA.id,
          slotCode: qA.slotCode,
          text: qA.translations.en,
          answer: ansA,
        },
        questionB: {
          questionId: qB.id,
          slotCode: qB.slotCode,
          text: qB.translations.en,
          answer: ansB,
        },
      });
    }
  }

  const consistencyPct =
    evaluatedPairs > 0 ? Math.round((pairScoreTotal / evaluatedPairs) * 100) : 100;

  const totalScore = highFlags * 3 + moderateFlags * 1;
  let tier: PriorityTier = "ROUTINE";

  if (highFlags >= 2 || totalScore >= 5 || criticalTriggers.length > 0) {
    tier = "URGENT";
  } else if (highFlags >= 1 || moderateFlags >= 2 || totalScore >= 2) {
    tier = "ELEVATED";
  }
  const flagSummary =
    highFlags === 0 && moderateFlags === 0
      ? "Clean psychometric floor · Routine clinical review"
      : `${highFlags} strong · ${moderateFlags} mild`;

  // Sort flagged items high first, then critical
  flaggedItems.sort((a, b) => {
    const rank = { high: 0, moderate: 1, low: 2 };
    return rank[a.riskLevel] - rank[b.riskLevel];
  });

  // Sort needsAttention critical first
  needsAttention.sort((a, b) => Number(b.isCritical) - Number(a.isCritical));

  return {
    scoredAnswers,
    flaggedItems,
    needsAttention,
    contradictoryPairs,
    criticalTriggers,
    highFlags,
    moderateFlags,
    totalScore,
    consistencyPct,
    tier,
    flagSummary,
  };
}
