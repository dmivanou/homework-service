export type GradeInput = { type: "test" | "text"; answer: string; correctAnswer: string; acceptedAnswers?: string[]; points: number };

export function normalizeAnswer(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/[\p{P}\p{S}\s]+/gu, "");
}

export function normalizeTestOption(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/[–—−]/g, "-").replace(/\s+/g, " ").trim();
}

function words(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function dice<T>(left: Set<T>, right: Set<T>) {
  const a = left; const b = right;
  if (!a.size || !b.size) return 0;
  let overlap = 0;
  for (const item of a) if (b.has(item)) overlap++;
  return (2 * overlap) / (a.size + b.size);
}

function similarity(left: string, right: string) {
  const leftWords = words(left); const rightWords = words(right);
  const wordScore = dice(new Set(leftWords), new Set(rightWords));
  if (leftWords.length < 3 || rightWords.length < 3) return wordScore;
  const bigrams = (items: string[]) => new Set(items.slice(1).map((word, index) => `${items[index]}\0${word}`));
  return wordScore * 0.65 + dice(bigrams(leftWords), bigrams(rightWords)) * 0.35;
}

function hasNegation(value: string) {
  const negative = new Set(["не", "нет", "нельзя", "никогда", "без"]);
  return words(value).some(word => negative.has(word));
}

export function gradeAnswer(input: GradeInput) {
  const candidates = [input.correctAnswer, ...(input.acceptedAnswers ?? [])].filter(Boolean);
  const normalize = input.type === "test" ? normalizeTestOption : normalizeAnswer;
  const exact = candidates.some(candidate => normalize(candidate) === normalize(input.answer));
  if (exact) return { status: "correct" as const, score: input.points, confidence: 100, feedback: "Ответ совпадает с эталоном." };
  if (input.type === "test") return { status: "incorrect" as const, score: 0, confidence: 100, feedback: "Выбран другой вариант." };
  const comparable = candidates.filter(candidate => hasNegation(candidate) === hasNegation(input.answer));
  const best = Math.max(...comparable.map(candidate => similarity(candidate, input.answer)), 0);
  if (best >= 0.78) return { status: "correct" as const, score: input.points, confidence: Math.round(best * 100), feedback: "Ответ автоматически сопоставлен с допустимой формулировкой." };
  return { status: "incorrect" as const, score: 0, confidence: Math.round(best * 100), feedback: "Ответ не совпал с эталоном или допустимыми вариантами." };
}

export function gradeSubmittedAnswer(input: GradeInput) {
  if (!input.answer.trim()) {
    return { status: "incorrect" as const, score: 0, confidence: 100, feedback: "Ответ не дан." };
  }
  return gradeAnswer(input);
}
