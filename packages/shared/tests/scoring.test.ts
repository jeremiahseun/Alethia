import { describe, expect, test } from "bun:test";
import {
  BASELINE_QUESTIONS,
  evaluateAssessment,
  type RawAnswerInput,
} from "../src/clinical";

function buildHealthyAnswers(): RawAnswerInput[] {
  return BASELINE_QUESTIONS.map((q) => {
    if (q.questionType === "text") {
      return {
        questionId: q.id,
        answer: "I go home, eat and rest with my family.",
      };
    }
    return {
      questionId: q.id,
      answer: q.direction === "positive" ? "Yes" : "No",
    };
  });
}

describe("evaluateAssessment (ID-keyed clinical scoring)", () => {
  test("clean profile returns ROUTINE, 0 flags, 100% consistency", () => {
    const res = evaluateAssessment(buildHealthyAnswers());
    expect(res.tier).toBe("ROUTINE");
    expect(res.highFlags).toBe(0);
    expect(res.moderateFlags).toBe(0);
    expect(res.totalScore).toBe(0);
    expect(res.consistencyPct).toBe(100);
    expect(res.criticalTriggers).toEqual([]);
    expect(res.contradictoryPairs).toEqual([]);
    expect(res.scoredAnswers).toHaveLength(20);
  });

  test("Q10 (firearms safety = No) triggers URGENT critical flag", () => {
    const answers = buildHealthyAnswers().map((a) =>
      a.questionId === 10 ? { ...a, answer: "No" } : a
    );
    const res = evaluateAssessment(answers);
    expect(res.tier).toBe("URGENT");
    expect(res.criticalTriggers).toContain(10);
    expect(res.needsAttention.some((n) => n.questionId === 10 && n.isCritical)).toBe(
      true
    );
  });

  test("Q13 (substance use = Yes) triggers URGENT critical flag", () => {
    const answers = buildHealthyAnswers().map((a) =>
      a.questionId === 13 ? { ...a, answer: "Yes" } : a
    );
    const res = evaluateAssessment(answers);
    expect(res.tier).toBe("URGENT");
    expect(res.criticalTriggers).toContain(13);
  });

  test("Q20 (not ready = No) triggers URGENT critical flag", () => {
    const answers = buildHealthyAnswers().map((a) =>
      a.questionId === 20 ? { ...a, answer: "No" } : a
    );
    const res = evaluateAssessment(answers);
    expect(res.tier).toBe("URGENT");
    expect(res.criticalTriggers).toContain(20);
  });

  test("detects contradictory opposite-direction pairs (Q3 Yes & Q9 Yes)", () => {
    const answers = buildHealthyAnswers().map((a) =>
      a.questionId === 9 ? { ...a, answer: "Yes" } : a
    );
    const res = evaluateAssessment(answers);
    expect(res.contradictoryPairs).toHaveLength(1);
    expect(res.contradictoryPairs[0]?.questionA.questionId).toBe(3);
    expect(res.contradictoryPairs[0]?.questionB.questionId).toBe(9);
    expect(res.consistencyPct).toBe(80);
  });

  test("1 moderate flag results in ROUTINE; 2 moderate flags result in ELEVATED", () => {
    const oneMod = buildHealthyAnswers().map((a) =>
      a.questionId === 2 ? { ...a, answer: "Sometimes" } : a
    );
    expect(evaluateAssessment(oneMod).tier).toBe("ROUTINE");

    const twoMod = oneMod.map((a) =>
      a.questionId === 5 ? { ...a, answer: "Sometimes" } : a
    );
    expect(evaluateAssessment(twoMod).tier).toBe("ELEVATED");
  });

  test("Q18 text answer is preserved without affecting numeric risk score", () => {
    const answers = buildHealthyAnswers().map((a) =>
      a.questionId === 18
        ? { ...a, answer: "No sleep, feeling very exhausted." }
        : a
    );
    const res = evaluateAssessment(answers);
    const q18 = res.scoredAnswers.find((s) => s.questionId === 18);
    expect(q18?.questionType).toBe("text");
    expect(q18?.flagged).toBe(false);
    expect(res.totalScore).toBe(0);
  });
});
