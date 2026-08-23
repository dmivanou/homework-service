import { normalizeTestOption } from "@/lib/grading";

export function uniqueOptions(values: string[]) {
  const seen = new Set<string>();
  return values.filter(value => {
    const key = normalizeTestOption(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function pointsLabel(points: number) {
  return points === 1 ? "балл" : points >= 2 && points <= 4 ? "балла" : "баллов";
}
