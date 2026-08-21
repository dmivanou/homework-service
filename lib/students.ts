const whitespace = /\s+/gu;

function normalizedIdentityPart(value: string) {
  return value.normalize("NFKC").trim().replace(whitespace, " ").toLocaleLowerCase("ru-RU");
}

export function studentIdentity(name: string, code: string | null) {
  const normalizedCode = code ? normalizedIdentityPart(code) : "";
  return normalizedCode ? `code:${normalizedCode}` : `name:${normalizedIdentityPart(name)}`;
}

export function validStudentIdentity(value: string) {
  if (value.length > 180) return false;
  return (value.startsWith("code:") && value.length > 5) || (value.startsWith("name:") && value.length > 5);
}

export function scorePercent(score: number, maxScore: number) {
  return maxScore > 0 ? Math.round(score / maxScore * 100) : 0;
}

export function attemptsLabel(value: number | null) {
  if (value === null) return "Без ограничений";
  if (value === 1) return "1 попытка";
  if (value >= 2 && value <= 4) return `${value} попытки`;
  return `${value} попыток`;
}
