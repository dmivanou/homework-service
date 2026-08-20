export type GradeInput = { type: "test" | "text"; answer: string; correctAnswer: string; acceptedAnswers?: string[]; points: number };

export function normalizeAnswer(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/[\p{P}\p{S}\s]+/gu, "");
}

function wordSet(value: string) {
  return new Set(value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? []);
}

function similarity(left: string, right: string) {
  const a = wordSet(left); const b = wordSet(right);
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const word of a) if (b.has(word)) overlap++;
  return (2 * overlap) / (a.size + b.size);
}

export function gradeAnswer(input: GradeInput) {
  const candidates = [input.correctAnswer, ...(input.acceptedAnswers ?? [])].filter(Boolean);
  const exact = candidates.some(candidate => normalizeAnswer(candidate) === normalizeAnswer(input.answer));
  if (exact) return { status: "correct" as const, score: input.points, confidence: 100, feedback: "Ответ совпадает с эталоном." };
  if (input.type === "test") return { status: "incorrect" as const, score: 0, confidence: 100, feedback: "Выбран другой вариант." };
  const best = Math.max(...candidates.map(candidate => similarity(candidate, input.answer)), 0);
  if (best >= 0.55) return { status: "review" as const, score: 0, confidence: Math.round(best * 100), feedback: "Формулировка похожа на эталон — нужно решение преподавателя." };
  return { status: "incorrect" as const, score: 0, confidence: Math.round((1 - best) * 100), feedback: "Ответ существенно отличается от эталона." };
}
