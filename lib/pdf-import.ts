export type ImportedQuestion = {
  type: "test" | "text";
  prompt: string;
  correctAnswer: string;
  options: string[];
  acceptedAnswers: string[];
  points: number;
  needsReview?: boolean;
  reviewReason?: string;
};

export type PdfImportResult = {
  title: string;
  format: string;
  questions: ImportedQuestion[];
  summary: string;
  warnings?: string[];
};

type PdfRun = { text: string; x: number; width: number; bold: boolean };
type PdfLine = { text: string; boldText: string; page: number; y: number; runs: PdfRun[] };
type PdfDocument = { text: string; lines: PdfLine[]; pages: number; lowTextPages: number[] };
type Block = { number: number; text: string; boldText: string; lines: PdfLine[] };
type GenericOption = { marker: string; text: string };
type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfJsPromise: Promise<PdfJs> | null = null;

async function importPublicModule(moduleUrl: string) {
  const response = await fetch(moduleUrl, { cache: "force-cache" });
  if (!response.ok) throw new Error("Не удалось загрузить модуль распознавания PDF. Обновите страницу и попробуйте снова.");
  const objectUrl = URL.createObjectURL(new Blob([await response.text()], { type: "text/javascript" }));
  try {
    return await import(/* @vite-ignore */ objectUrl) as PdfJs;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function loadPdfJs() {
  pdfJsPromise ??= importPublicModule("/pdf.min.mjs?v=5.4.149").catch(error => {
    pdfJsPromise = null;
    throw error;
  });
  return pdfJsPromise;
}

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const plain = (value: string) => clean(value).replace(/[’‘]/g, "'").replace(/[–—]/g, "-");
const comparable = (value: string) => plain(value).toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, "");
const normalizeTestOption = (value: string) => value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/[–—−]/g, "-").replace(/\s+/g, " ").trim();

type QuestionStart = { number: number; body: string };

function questionStart(value: string): QuestionStart | undefined {
  const labelled = value.match(/^\s*(?:(?:question|вопрос)\s+|№\s*)(\d{1,3})(?:\s*[.):]\s*|\s*[-–—]\s*|\s+)(.+)$/iu);
  const ordinary = value.match(/^\s*(\d{1,3})\s*(?:[.):]|\s+[-–—]\s+)\s*(.+)$/u);
  const match = labelled ?? ordinary;
  if (!match) return undefined;
  const number = Number(match[1]);
  const body = clean(match[2]);
  return number >= 1 && number <= 999 && body ? { number, body } : undefined;
}

type OptionMarker = { marker: string; start: number; textStart: number };

function optionMarkers(value: string): OptionMarker[] {
  const pattern = /(?:^|\s)(?:\(([A-HА-З]|\d{1,2})\)|\[([A-HА-З]|\d{1,2})\]|([A-HА-З]|\d{1,2})\s*(?:[).:]|\s+[-–—]\s+))\s*/giu;
  return [...value.matchAll(pattern)].map(match => {
    const leading = match[0].length - match[0].trimStart().length;
    return {
      marker: (match[1] ?? match[2] ?? match[3]).toUpperCase(),
      start: (match.index ?? 0) + leading,
      textStart: (match.index ?? 0) + match[0].length,
    };
  });
}

function parseInlineOptions(value: string) {
  const markers = optionMarkers(value);
  if (markers.length < 2 || markers.length > 8) return { prompt: clean(value), options: [] as GenericOption[] };
  const markerKinds = new Set(markers.map(item => /^\d+$/.test(item.marker) ? "number" : "letter"));
  if (markerKinds.size !== 1) return { prompt: clean(value), options: [] as GenericOption[] };
  if ([...markerKinds][0] === "number") {
    const numbers = markers.map(item => Number(item.marker));
    if (!numbers.every((number, index) => number === index + 1)) return { prompt: clean(value), options: [] as GenericOption[] };
  }
  const options = markers.map((marker, index) => ({
    marker: marker.marker,
    text: clean(value.slice(marker.textStart, markers[index + 1]?.start ?? value.length)),
  })).filter(option => option.text);
  if (options.some(option => Boolean(option.text.match(dottedBlankPattern)))) return { prompt: clean(value), options: [] as GenericOption[] };
  return options.length === markers.length
    ? { prompt: clean(value.slice(0, markers[0].start)), options }
    : { prompt: clean(value), options: [] as GenericOption[] };
}

async function readPdf(file: File): Promise<PdfDocument> {
  const pdfjs = await loadPdfJs();
  if (typeof window !== "undefined" && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  const lines: PdfLine[] = [];
  const lowTextPages: number[] = [];
  try {
    pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const pageText = content.items.flatMap(item => "str" in item ? [item.str] : []).join(" ");
        if (comparable(pageText).length < 20) lowTextPages.push(pageNumber);
        // Loading the operator list resolves the embedded font objects. The key
        // PDFs encode correct answers as bold text, so the real font name matters.
        await page.getOperatorList();
        const buckets: Array<{ y: number; runs: PdfRun[] }> = [];
        for (const raw of content.items) {
          if (!("str" in raw) || !raw.str.trim()) continue;
          const item = raw as typeof raw & { str: string; fontName: string; transform: number[]; width: number };
          const y = item.transform[5];
          let bucket = buckets.find(candidate => Math.abs(candidate.y - y) < 2.2);
          if (!bucket) { bucket = { y, runs: [] }; buckets.push(bucket); }
          let fontName = item.fontName;
          try {
            const font = (page as unknown as { commonObjs: { get(name: string): { name?: string; fallbackName?: string } } }).commonObjs.get(item.fontName);
            fontName += ` ${font?.name ?? ""} ${font?.fallbackName ?? ""}`;
          } catch { /* The text item is still usable if font metadata is unavailable. */ }
          bucket.runs.push({ text: item.str, x: item.transform[4], width: item.width, bold: /bold|semibold|demi/i.test(fontName) });
        }
        buckets.sort((a, b) => b.y - a.y);
        for (const bucket of buckets) {
          const runs = bucket.runs.sort((a, b) => a.x - b.x);
          let text = "";
          let boldText = "";
          let previousEnd = 0;
          for (const run of runs) {
            const gap = text && run.x - previousEnd > 1.8 ? " " : "";
            text += gap + run.text;
            if (run.bold) boldText += (boldText ? " " : "") + run.text;
            previousEnd = run.x + run.width;
          }
          lines.push({ text: clean(text), boldText: clean(boldText), page: pageNumber, y: bucket.y, runs });
        }
      } finally {
        page.cleanup();
      }
    }
    return { text: lines.map(line => line.text).join("\n"), lines, pages: pageCount, lowTextPages };
  } finally {
    if (pdf) await pdf.destroy().catch(() => undefined);
    else await loadingTask.destroy().catch(() => undefined);
  }
}

function numberedBlocks(lines: PdfLine[], start = 0, end = lines.length, max = 999): Block[] {
  const blocks: Block[] = [];
  for (const line of lines.slice(start, end)) {
    if (/^©?kate\.n\.eng/i.test(line.text)) continue;
    const match = line.text.match(/^\s*(\d{1,3})\.\s*(.+)/);
    const number = match ? Number(match[1]) : 0;
    if (match && number >= 1 && number <= max) {
      blocks.push({ number, text: line.text, boldText: line.boldText, lines: [line] });
    } else if (blocks.length) {
      const current = blocks[blocks.length - 1];
      current.text = clean(`${current.text} ${line.text}`);
      current.boldText = clean(`${current.boldText} ${line.boldText}`);
      current.lines.push(line);
    }
  }
  return blocks;
}

function splitOptions(text: string) {
  const options: Array<{ number: string; text: string }> = [];
  const regex = /(\d)\)\s*(.*?)(?=\s+\d\)\s*|$)/g;
  for (const match of text.matchAll(regex)) {
    const value = clean(match[2]);
    if (value) options.push({ number: match[1], text: value });
  }
  return options;
}

function correctOption(line: PdfLine, options: Array<{ number: string; text: string }>) {
  const bold = clean(line.boldText.replace(/^A[1-4][.:]?\s*/i, ""));
  if (!bold) return undefined;
  const normalizedBold = normalizeTestOption(bold);
  const marked = options.filter(option => {
    const text = normalizeTestOption(option.text);
    const withMarker = normalizeTestOption(`${option.number}) ${option.text}`);
    return normalizedBold === text || normalizedBold === withMarker || normalizedBold.includes(withMarker);
  });
  if (marked.length === 1) return marked[0];
  const comparableCounts = new Map<string, number>();
  options.forEach(option => comparableCounts.set(comparable(option.text), (comparableCounts.get(comparable(option.text)) ?? 0) + 1));
  const fallback = options.filter(option => comparableCounts.get(comparable(option.text)) === 1 && comparable(bold).includes(comparable(option.text)));
  return fallback.length === 1 ? fallback[0] : undefined;
}

function removeLeadingNumber(text: string) {
  return questionStart(text)?.body ?? clean(text);
}

function parseA1A4(keys: PdfDocument): PdfImportResult {
  const blocks = numberedBlocks(keys.lines, 0, keys.lines.length, 20).filter(block => block.lines.some(line => /^A1[.:]/.test(line.text)));
  const questions: ImportedQuestion[] = [];
  let unresolved = 0;
  for (const block of blocks) {
    const firstOption = block.lines.findIndex(line => /^A1[.:]/.test(line.text));
    const passage = removeLeadingNumber(block.lines.slice(0, firstOption).map(line => line.text).join(" "));
    for (const label of ["A1", "A2", "A3", "A4"]) {
      const line = block.lines.find(item => new RegExp(`^${label}[.:]`).test(item.text));
      if (!line) continue;
      const options = splitOptions(line.text.replace(/^A[1-4][.:]\s*/, ""));
      if (options.length < 2) continue;
      const correct = correctOption(line, options);
      const base = {
        type: "test",
        prompt: `Текст ${block.number}. Выберите правильный вариант для ${label}.\n${passage}`,
        options: options.map(option => option.text),
        acceptedAnswers: [],
        points: 1,
      };
      if (correct) questions.push({ ...base, correctAnswer: correct.text });
      else {
        questions.push(reviewQuestion(base, `В ключах не выделен один правильный вариант для ${label}.`));
        unresolved++;
      }
    }
  }
  if (!questions.length) throw new Error("Не удалось определить вопросы и варианты в файле ключей A1-A4.");
  return {
    title: "A1-A4 Revision", format: "A1-A4", questions, summary: `${questions.length} вопросов с выбором ответа`,
    warnings: unresolved ? [`${unresolved} ответов A1-A4 отмечены для ручного выбора.`] : [],
  };
}

function matchInsertedAnswers(practice: string, keys: string) {
  const source = plain(practice);
  const target = plain(keys);
  const parts = source.split("...");
  if (parts.length < 2) return [];
  const escaped = parts.map(part => part.split(/\s+/).map(token => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"));
  const pattern = `^${escaped.map((part, index) => index < escaped.length - 1 ? `${part}(.*?)` : part).join("")}$`;
  const result = target.match(new RegExp(pattern, "i"));
  return result ? result.slice(1).map(value => clean(value)) : [];
}

function markBlank(text: string, target: number) {
  let index = -1;
  return text.replace(/\.\.\./g, () => (++index === target ? "[____]" : "…"));
}

function parseArticles(practice: PdfDocument, keys: PdfDocument): PdfImportResult {
  const practiceBlocks = numberedBlocks(practice.lines, 0, practice.lines.length, 40).filter(block => block.text.includes("..."));
  const keyBlocks = numberedBlocks(keys.lines, 0, keys.lines.length, 40);
  const questions: ImportedQuestion[] = [];
  let unresolved = 0;
  for (const source of practiceBlocks) {
    const answerBlock = keyBlocks.find(block => block.number === source.number);
    const blanks = (source.text.match(/\.\.\./g) ?? []).length;
    const answers = answerBlock ? matchInsertedAnswers(source.text, answerBlock.text) : [];
    const aligned = answers.length === blanks && answers.every(answer => answer && !/^(?:(?:\.\s*){3,}|…(?:\s*[.…])*)$/u.test(answer));
    for (let index = 0; index < blanks; index++) {
      const answer = aligned ? answers[index] : "";
      const base = {
        type: "text" as const,
        prompt: `Введите артикль или X, если артикль не нужен.\n${markBlank(source.text, index)}`,
        options: [], acceptedAnswers: /^x$/i.test(answer) ? ["-", "—", "без артикля", "no article", "ничего"] : [], points: 1,
      };
      if (answer) questions.push({ ...base, correctAnswer: answer });
      else {
        questions.push(reviewQuestion(base, "Артикль для этого пропуска отсутствует или не сопоставился с ключом."));
        unresolved++;
      }
    }
  }
  if (!questions.length) throw new Error("Не удалось определить пропуски в файле ARTICLES.");
  return {
    title: "Articles with Names", format: "ARTICLES", questions, summary: `${practiceBlocks.length} предложений, ${questions.length} пропусков`,
    warnings: unresolved ? [`${unresolved} артиклей отмечены для ручного ввода.`] : [],
  };
}

function sectionIndex(lines: PdfLine[], pattern: RegExp) {
  return lines.findIndex(line => pattern.test(line.text));
}

function blocksInSection(document: PdfDocument, start: number, end: number, max: number) {
  return numberedBlocks(document.lines, start + 1, end < 0 ? document.lines.length : end, max);
}

function dialoguePairs(lines: PdfLine[], start: number, end: number) {
  const pairs: Array<{ a: PdfLine; b: PdfLine }> = [];
  let a: PdfLine | null = null;
  for (const line of lines.slice(start + 1, end < 0 ? lines.length : end)) {
    if (/^A:\s*/.test(line.text)) a = line;
    if (a && /^B:\s*/.test(line.text)) { pairs.push({ a, b: line }); a = null; }
  }
  return pairs;
}

function markedFragmentNumber(block: Block | undefined) {
  if (!block) return "";
  const direct = block.boldText.match(/\(([1-5])\)/)?.[1];
  if (direct) return direct;
  for (const line of block.lines) {
    if (!line.boldText) continue;
    const source = plain(line.text);
    const marked = plain(line.boldText);
    const index = source.toLocaleLowerCase("en-US").indexOf(marked.toLocaleLowerCase("en-US"));
    if (index < 0) continue;
    const nextMarker = source.slice(index + marked.length).match(/\s*\(([1-5])\)/)?.[1];
    if (nextMarker) return nextMarker;
  }
  return "";
}

function markedFragmentNumbers(block: Block | undefined) {
  if (!block) return null;
  const markers = new Set<string>();
  const reconstructed = block.lines.map(line => {
    let text = "";
    let previousEnd = 0;
    let spanStart = -1;
    const spans: Array<{ start: number; end: number }> = [];
    for (const run of line.runs) {
      const gap = text && run.x - previousEnd > 1.8 ? " " : "";
      if (run.bold && spanStart < 0) spanStart = text.length + gap.length;
      if (!run.bold && spanStart >= 0) {
        spans.push({ start: spanStart, end: text.length });
        spanStart = -1;
      }
      text += gap + run.text;
      previousEnd = run.x + run.width;
    }
    if (spanStart >= 0) spans.push({ start: spanStart, end: text.length });
    return { text, spans };
  });
  const fullText = reconstructed.map(line => line.text).join(" ");
  let lineOffset = 0;
  let spanCount = 0;
  let resolvedSpanCount = 0;
  for (const line of reconstructed) {
    for (const span of line.spans) {
      const markedText = line.text.slice(span.start, span.end);
      if (/^\s*(?:№\s*)?\d{1,3}\s*[.):]?\s*$/iu.test(markedText)) continue;
      spanCount++;
      const direct = [...markedText.matchAll(/\(([1-5])\)/g)].map(match => match[1]);
      if (direct.length) {
        direct.forEach(marker => markers.add(marker));
        resolvedSpanCount++;
        continue;
      }
      const next = fullText.slice(lineOffset + span.end).match(/\s*\(([1-5])\)/)?.[1];
      if (next) {
        markers.add(next);
        resolvedSpanCount++;
      }
    }
    lineOffset += line.text.length + 1;
  }

  if (spanCount && resolvedSpanCount !== spanCount) return null;
  if (!spanCount) {
    for (const match of block.boldText.matchAll(/\(([1-5])\)/g)) markers.add(match[1]);
    const fallback = markedFragmentNumber(block);
    if (fallback) markers.add(fallback);
  }
  return markers.size ? markers : null;
}

function parseQuestions(practice: PdfDocument, keys: PdfDocument): PdfImportResult {
  const p = {
    one: sectionIndex(practice.lines, /^1\.\s*Tag questions/i),
    two: sectionIndex(practice.lines, /^2\.\s*Echo questions/i),
    three: sectionIndex(practice.lines, /^3\.\s*Read the sentences/i),
    four: sectionIndex(practice.lines, /^4\.\s*A7-A8/i),
    five: sectionIndex(practice.lines, /^5\.\s*Read the sentences/i),
    six: sectionIndex(practice.lines, /^6\.\s*B4-B6/i),
  };
  const k = {
    one: sectionIndex(keys.lines, /^1\.\s*Tag questions/i),
    two: sectionIndex(keys.lines, /^2\.\s*Echo questions/i),
    three: sectionIndex(keys.lines, /^3\.\s*Read the sentences/i),
    four: sectionIndex(keys.lines, /^4\.\s*A7-A8/i),
    five: sectionIndex(keys.lines, /^5\.\s*Read the sentences/i),
    six: sectionIndex(keys.lines, /^6\.\s*B4-B6/i),
  };
  if (Object.values(p).some(index => index < 0) || Object.values(k).some(index => index < 0)) throw new Error("В паре QUESTIONS не найдены все шесть разделов.");
  const questions: ImportedQuestion[] = [];
  let unresolved = 0;

  const sectionOnePractice = blocksInSection(practice, p.one, p.two, 10);
  const sectionOneKeys = blocksInSection(keys, k.one, k.two, 10);
  for (const source of sectionOnePractice) {
    const answer = sectionOneKeys.find(block => block.number === source.number);
    const optionLine = source.lines.find(line => /^1\)/.test(line.text));
    const keyLine = answer?.lines.find(line => /^1\)/.test(line.text));
    if (!optionLine) continue;
    const options = splitOptions(optionLine.text);
    if (options.length < 2) continue;
    const correct = keyLine ? correctOption(keyLine, options) : undefined;
    const statement = source.lines.slice(0, source.lines.indexOf(optionLine)).map(line => line.text).join(" ");
    const base = { type: "test" as const, prompt: removeLeadingNumber(statement), options: options.map(option => option.text), acceptedAnswers: [], points: 1 };
    if (correct) questions.push({ ...base, correctAnswer: correct.text });
    else {
      questions.push(reviewQuestion(base, "Правильный вариант в разделе Tag questions не выделен однозначно."));
      unresolved++;
    }
  }

  const practiceDialogues = dialoguePairs(practice.lines, p.two, p.three);
  const keyDialogues = dialoguePairs(keys.lines, k.two, k.three);
  practiceDialogues.forEach((pair, index) => {
    const keyPair = keyDialogues[index];
    const answer = clean(keyPair?.b.text.replace(/^B:\s*/, "") ?? "");
    const base = { type: "text" as const, prompt: `${pair.a.text}\n${pair.b.text}`, options: [], acceptedAnswers: [], points: 1 };
    if (answer && !answer.includes("...")) questions.push({ ...base, correctAnswer: answer });
    else {
      questions.push(reviewQuestion(base, "Ответ на реплику отсутствует или не сопоставился с ключом."));
      unresolved++;
    }
  });

  const sectionThreePractice = blocksInSection(practice, p.three, p.four, 14);
  const sectionThreeKeys = blocksInSection(keys, k.three, k.four, 14);
  for (const source of sectionThreePractice) {
    const answer = sectionThreeKeys.find(block => block.number === source.number);
    const base = { type: "test" as const, prompt: `Определите, правильно ли построено предложение.\n${removeLeadingNumber(source.text)}`, options: ["Правильно", "Есть ошибка"], acceptedAnswers: [], points: 1 };
    if (answer) questions.push({ ...base, correctAnswer: /\bOK\s*$/i.test(answer.text) ? "Правильно" : "Есть ошибка" });
    else {
      questions.push(reviewQuestion(base, "В ключе не указано, правильно ли построено предложение."));
      unresolved++;
    }
  }

  const sectionFourPractice = blocksInSection(practice, p.four, p.five, 8);
  const sectionFourKeys = blocksInSection(keys, k.four, k.five, 8);
  for (const source of sectionFourPractice) {
    const answer = sectionFourKeys.find(block => block.number === source.number);
    const marker = markedFragmentNumber(answer);
    const base = { type: "test" as const, prompt: `Найдите ошибочный фрагмент.\n${removeLeadingNumber(source.text)}`, options: ["1", "2", "3", "4", "5"], acceptedAnswers: [], points: 1 };
    if (marker) questions.push({ ...base, correctAnswer: marker });
    else {
      questions.push(reviewQuestion(base, "Ключ не выделяет один ошибочный фрагмент."));
      unresolved++;
    }
  }

  const sectionFivePractice = blocksInSection(practice, p.five, p.six, 15);
  const sectionFiveKeys = blocksInSection(keys, k.five, k.six, 15);
  for (const source of sectionFivePractice) {
    const answer = sectionFiveKeys.find(block => block.number === source.number);
    const isCorrect = Boolean(answer && /\bOK\s*$/i.test(answer.text));
    const oddWord = clean(answer?.boldText.replace(/\bOK\b/gi, "") ?? "");
    const correctAnswer = isCorrect ? "OK" : oddWord;
    const base = { type: "text" as const, prompt: `Введите одно лишнее слово. Если ошибки нет, введите OK.\n${removeLeadingNumber(source.text)}`, options: [], acceptedAnswers: isCorrect ? ["верно", "правильно"] : [], points: 1 };
    if (correctAnswer) questions.push({ ...base, correctAnswer });
    else {
      questions.push(reviewQuestion(base, "Лишнее слово не выделено и отметка OK отсутствует."));
      unresolved++;
    }
  }

  const sectionSixPractice = blocksInSection(practice, p.six, practice.lines.length, 25);
  const sectionSixKeys = blocksInSection(keys, k.six, keys.lines.length, 25);
  for (const source of sectionSixPractice) {
    const answer = sectionSixKeys.find(block => block.number === source.number);
    const correctAnswer = clean(answer?.boldText ?? "");
    const base = { type: "text" as const, prompt: `Вставьте одно пропущенное слово.\n${removeLeadingNumber(source.text)}`, options: [], acceptedAnswers: [], points: 1 };
    if (correctAnswer) questions.push({ ...base, correctAnswer });
    else {
      questions.push(reviewQuestion(base, "Пропущенное слово в ключе не выделено."));
      unresolved++;
    }
  }

  if (!questions.length) throw new Error("Не удалось определить задания в файле QUESTIONS.");
  return {
    title: "Questions Practice", format: "QUESTIONS", questions, summary: `${questions.length} заданий из 6 разделов`,
    warnings: unresolved ? [`${unresolved} ответов QUESTIONS отмечены для ручного ввода.`] : [],
  };
}

// Do not let the full stop in `1. ...` become part of the blank itself.
const dottedBlankPattern = /(?<![\p{L}\p{N}])(?:(?:\.\s*){3,}|…(?:\s*[.…])*)/gu;

function flexiblePdfFragment(value: string) {
  const tokens = plain(value).match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!tokens.length) {
    // A slash/semicolon between two blanks separates two distinct answers.
    // Keeping that delimiter prevents the first lazy capture from becoming
    // empty while the second capture consumes `on/off` in its entirety.
    const punctuation = plain(value).replace(/\s+/g, "");
    if (punctuation.includes("/")) return "\\s*\\/\\s*";
    if (punctuation.includes(";")) return "\\s*;\\s*";
    return "[\\s\\p{P}\\p{S}]*";
  }
  const separator = "[\\s\\p{P}\\p{S}]*";
  return separator + tokens
    .map(token => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(separator) + separator;
}

function matchDottedAnswers(practice: string, keys: string) {
  const source = plain(practice).replace(dottedBlankPattern, "[[PDF_BLANK]]");
  const parts = source.split("[[PDF_BLANK]]");
  if (parts.length < 2) return [];
  const pattern = parts.map(flexiblePdfFragment).map((part, index) => index < parts.length - 1 ? `${part}\\s*(.*?)\\s*` : part).join("");
  const result = plain(keys).match(new RegExp(`^${pattern}$`, "iu"));
  return result ? result.slice(1).map(value => clean(value)) : [];
}

function markDottedBlank(text: string, target = 0) {
  let index = -1;
  return text.replace(dottedBlankPattern, () => (++index === target ? "[____]" : "…"));
}

type CardItem = Block & { card: number };

function cardItems(document: PdfDocument, start: number, end: number) {
  const items: CardItem[] = [];
  let card = 0;
  for (const line of document.lines.slice(start + 1, end < 0 ? document.lines.length : end)) {
    if (/^©?kate\.n\.eng/i.test(line.text)) continue;
    const cardMatch = line.text.match(/^CARD\s+(\d{1,2})\b/i);
    if (cardMatch) { card = Number(cardMatch[1]); continue; }
    const itemMatch = line.text.match(/^\s*([1-3])\.\s*(.+)/);
    if (card && itemMatch) {
      items.push({ card, number: Number(itemMatch[1]), text: line.text, boldText: line.boldText, lines: [line] });
    } else if (items.length && card === items[items.length - 1].card) {
      const current = items[items.length - 1];
      current.text = clean(`${current.text} ${line.text}`);
      current.boldText = clean(`${current.boldText} ${line.boldText}`);
      current.lines.push(line);
    }
  }
  return items;
}

type SlashPair = { left: string; right: string; correct: "left" | "right" };

function normalizeSlashOperand(value: string, side: "left" | "right") {
  const source = clean(value);
  if (/^due\s+to$/i.test(source)) return "Due to";
  if (/^back\s+to$/i.test(source)) return "back to";
  const words = source.match(/[\p{L}\p{N}X]+/giu) ?? [];
  return side === "left" ? (words.at(-1) ?? source) : (words[0] ?? source);
}

function boldContainsChoice(boldText: string, choice: string) {
  const source = plain(boldText);
  const target = plain(choice);
  if (!source || !target) return false;
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, "iu").test(source);
}

function slashPairsFromRuns(line: PdfLine) {
  const fragments: Array<{ text: string; bold: boolean; slash: boolean }> = [];
  for (const run of line.runs) {
    for (const part of run.text.split(/(\/)/)) {
      if (!part) continue;
      fragments.push({ text: clean(part), bold: run.bold, slash: part === "/" });
    }
  }
  const pairs: SlashPair[] = [];
  for (let index = 0; index < fragments.length; index++) {
    if (!fragments[index].slash) continue;
    const left = fragments.slice(0, index).reverse().find(fragment => !fragment.slash && fragment.text);
    const right = fragments.slice(index + 1).find(fragment => !fragment.slash && fragment.text);
    if (!left || !right || left.bold === right.bold) continue;
    pairs.push({ left: normalizeSlashOperand(left.text, "left"), right: normalizeSlashOperand(right.text, "right"), correct: left.bold ? "left" : "right" });
  }
  return pairs;
}

function slashPairsFromText(line: PdfLine) {
  const pairs: SlashPair[] = [];
  const pattern = /(Due\s+to|[\p{L}\p{N}X]+)\s*\/\s*(back\s+to|[\p{L}\p{N}X]+)/giu;
  for (const match of line.text.matchAll(pattern)) {
    const leftMarked = boldContainsChoice(line.boldText, match[1]);
    const rightMarked = boldContainsChoice(line.boldText, match[2]);
    if (leftMarked === rightMarked) continue;
    pairs.push({ left: normalizeSlashOperand(match[1], "left"), right: normalizeSlashOperand(match[2], "right"), correct: leftMarked ? "left" : "right" });
  }
  return pairs;
}

function slashPairs(block: Block) {
  return block.lines.flatMap(line => {
    const fromRuns = slashPairsFromRuns(line);
    return fromRuns.length ? fromRuns : slashPairsFromText(line);
  });
}

function slashQuestion(block: Block, answerBlock: Block | undefined) {
  if (!answerBlock) return undefined;
  const pairs = slashPairs(answerBlock);
  if (!pairs.length || pairs.length !== (block.text.match(/\//g) ?? []).length) return undefined;
  let choices: Array<{ values: string[]; correct: boolean }> = [{ values: [], correct: true }];
  for (const pair of pairs) {
    choices = choices.flatMap(choice => [
      { values: [...choice.values, pair.left], correct: choice.correct && pair.correct === "left" },
      { values: [...choice.values, pair.right], correct: choice.correct && pair.correct === "right" },
    ]);
  }
  const options = choices.map(choice => choice.values.join("; "));
  const correctAnswer = options[choices.findIndex(choice => choice.correct)];
  if (!correctAnswer) return undefined;
  const source = removeLeadingNumber(block.text).replace(/\s*\/\s*/g, " / ");
  return {
    type: "test" as const,
    prompt: `Раздел 1 · Choose the best option\n${pairs.length > 1 ? "Выберите сочетание вариантов в порядке пропусков.\n" : ""}${source}`,
    correctAnswer,
    options,
    acceptedAnswers: [],
    points: 1,
  };
}

function slashReviewQuestion(block: Block, sectionTitle = "Choose the best option") {
  const pattern = /(Due\s+to|[\p{L}\p{N}X]+)\s*\/\s*(back\s+to|[\p{L}\p{N}X]+)/giu;
  const pairs = [...block.text.matchAll(pattern)].map(match => ({
    left: normalizeSlashOperand(match[1], "left"),
    right: normalizeSlashOperand(match[2], "right"),
  }));
  const slashCount = (block.text.match(/\//g) ?? []).length;
  // At most three binary choices produce the eight options supported by the
  // normal test editor. If the slash structure is less clear, omit the block.
  if (!pairs.length || pairs.length !== slashCount || pairs.length > 3) return undefined;
  let combinations: string[][] = [[]];
  for (const pair of pairs) combinations = combinations.flatMap(values => [[...values, pair.left], [...values, pair.right]]);
  const options = combinations.map(values => values.join("; "));
  if (new Set(options.map(normalizeTestOption)).size !== options.length) return undefined;
  const source = removeLeadingNumber(block.text).replace(/\s*\/\s*/g, " / ");
  return reviewQuestion({
    type: "test",
    prompt: `Раздел 1 · ${sectionTitle}\n${pairs.length > 1 ? "Выберите сочетание вариантов в порядке пропусков.\n" : ""}${source}`,
    options,
    acceptedAnswers: [],
    points: 1,
  }, "Правильный вариант в ключах отсутствует или выделен неоднозначно.");
}

type UseOfEnglishRow = { number: number; options: string[]; correctAnswer: string };
type UseOfEnglishPassage = { number: number; lines: string[]; rows: UseOfEnglishRow[] };

function parsePotentialUseOfEnglishOptionRow(line: PdfLine): UseOfEnglishRow | undefined {
  const rowMatch = line.text.match(/^\s*([1-8])\s+(?!\.)(.+)/);
  if (!rowMatch) return undefined;
  let optionGroups: Array<{ text: string; bold: boolean }> = [];
  if (line.runs.length > 1) {
    const runs = [...line.runs].sort((a, b) => a.x - b.x);
    const firstValue = clean(runs[0].text);
    const valueRuns = /^([1-8])$/.test(firstValue) ? runs.slice(1) : runs;
    for (const run of valueRuns) {
      const previous = optionGroups[optionGroups.length - 1] as ({ text: string; bold: boolean; end?: number } | undefined);
      const previousEnd = previous?.end ?? 0;
      if (!previous || run.x - previousEnd > 25) {
        optionGroups.push({ text: clean(run.text), bold: run.bold, end: run.x + run.width } as { text: string; bold: boolean; end: number });
      } else {
        previous.text = clean(`${previous.text}${run.x - previousEnd > 1.8 ? " " : ""}${run.text}`);
        previous.bold ||= run.bold;
        previous.end = run.x + run.width;
      }
    }
  }
  if (optionGroups.length !== 5) {
    const fallback = rowMatch[2].split(/\s+/).map(clean).filter(Boolean);
    if (fallback.length !== 5) return undefined;
    optionGroups = fallback.map(option => ({ text: option, bold: boldContainsChoice(line.boldText, option) }));
  }
  const marked = optionGroups.filter(option => option.bold);
  let correct = marked.length === 1 ? marked[0] : undefined;
  if (!correct && line.boldText) {
    const exact = optionGroups.filter(option => comparable(option.text) === comparable(line.boldText));
    if (exact.length === 1) correct = exact[0];
  }
  return { number: Number(rowMatch[1]), options: optionGroups.map(option => option.text), correctAnswer: correct?.text ?? "" };
}

function parseUseOfEnglishOptionRow(line: PdfLine): UseOfEnglishRow | undefined {
  const row = parsePotentialUseOfEnglishOptionRow(line);
  return row?.correctAnswer ? row : undefined;
}

function parseUseOfEnglishPassages(document: PdfDocument, start: number, includeUnanswered = false) {
  const passages: UseOfEnglishPassage[] = [];
  let current: UseOfEnglishPassage | null = null;
  for (const line of document.lines.slice(start + 1)) {
    if (/^©?kate\.n\.eng/i.test(line.text)) continue;
    const optionRow = includeUnanswered ? parsePotentialUseOfEnglishOptionRow(line) : parseUseOfEnglishOptionRow(line);
    if (optionRow && current) { current.rows.push(optionRow); continue; }
    const passageStart = line.text.match(/^\s*([1-4])\s*\.\s*(.+)/);
    if (passageStart) {
      if (current) passages.push(current);
      current = { number: Number(passageStart[1]), lines: [passageStart[2]], rows: [] };
    } else if (current) {
      current.lines.push(line.text);
    }
  }
  if (current) passages.push(current);
  return passages;
}

function markUseOfEnglishBlank(text: string, target: number) {
  return text.replace(/([1-8])\s*\.\s*(?:\.(?:\s*\.){2,}|…+)/g, (value, number: string) => Number(number) === target ? "[____]" : "…");
}

function prepositionsSections(document: PdfDocument) {
  return {
    one: sectionIndex(document.lines, /^1\s*\.\s*Choose the best option/i),
    two: sectionIndex(document.lines, /^2\s*\.\s*B1\s*-\s*B3\s*\.\s*Insert the right prepositions/i),
    three: sectionIndex(document.lines, /^3\s*\.\s*B7\s*-\s*B8\s*\.\s*Find the common word/i),
    four: sectionIndex(document.lines, /^4\s*\.\s*B19\s*-\s*B22\s*\.\s*Word building/i),
    five: sectionIndex(document.lines, /^5\s*\.\s*A9\s*-\s*A12\s+Use of English/i),
  };
}

function assertPrepositionsSections(sections: ReturnType<typeof prepositionsSections>, source: string) {
  const entries = Object.entries(sections);
  if (entries.some(([, index]) => index < 0) || entries.some(([, index], position) => position > 0 && index <= entries[position - 1][1])) {
    throw new Error(`В файле ${source} не найдены все пять разделов PREPOSITIONS DE в ожидаемом порядке.`);
  }
}

function parsePrepositionsDe(practice: PdfDocument, keys: PdfDocument): PdfImportResult {
  const p = prepositionsSections(practice);
  const k = prepositionsSections(keys);
  assertPrepositionsSections(p, "с заданиями");
  assertPrepositionsSections(k, "с ключами");
  const questions: ImportedQuestion[] = [];
  const warnings: string[] = [];
  const counts = { slash: 0, cards: 0, common: 0, building: 0, use: 0 };
  const unresolved = { slash: 0, cards: 0, common: 0, building: 0, use: 0 };

  const slashPractice = blocksInSection(practice, p.one, p.two, 50);
  const slashKeys = blocksInSection(keys, k.one, k.two, 50);
  for (const source of slashPractice) {
    const question = slashQuestion(source, slashKeys.find(block => block.number === source.number));
    if (question) { questions.push(question); counts.slash++; continue; }
    const review = slashReviewQuestion(source);
    if (review) { questions.push(review); counts.slash++; unresolved.slash++; }
  }
  if (unresolved.slash) warnings.push(`${unresolved.slash} ответов Choose the best option отмечены для ручного выбора.`);
  if (counts.slash < slashPractice.length) warnings.push(`${slashPractice.length - counts.slash} заданий Choose the best option не добавлены: структуру вариантов не удалось определить.`);

  const cardPractice = cardItems(practice, p.two, p.three);
  const cardKeys = cardItems(keys, k.two, k.three);
  for (const source of cardPractice) {
    const answer = cardKeys.find(item => item.card === source.card && item.number === source.number);
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    const base = {
      type: "text" as const,
      prompt: `Раздел 2 · Insert the right prepositions\nКарточка ${source.card}, предложение ${source.number}.\n${markDottedBlank(removeLeadingNumber(source.text))}`,
      options: [],
      acceptedAnswers: [],
      points: 1,
    };
    if (matches.length !== 1 || !matches[0]) {
      questions.push(reviewQuestion(base, "Предлог для этого пропуска отсутствует в ключах или неоднозначен."));
      counts.cards++; unresolved.cards++;
      continue;
    }
    questions.push({ ...base, correctAnswer: matches[0] });
    counts.cards++;
  }
  if (unresolved.cards) warnings.push(`${unresolved.cards} пропусков из карточек отмечены для ручного ввода.`);

  const commonPractice = blocksInSection(practice, p.three, p.four, 100);
  const commonKeys = blocksInSection(keys, k.three, k.four, 100);
  for (let index = 0; index + 1 < commonPractice.length; index += 2) {
    const first = commonPractice[index];
    const second = commonPractice[index + 1];
    const firstKey = commonKeys.find(block => block.number === first.number);
    const secondKey = commonKeys.find(block => block.number === second.number);
    const firstAnswers = firstKey ? matchDottedAnswers(first.text, firstKey.text) : [];
    const secondAnswers = secondKey ? matchDottedAnswers(second.text, secondKey.text) : [];
    const base = {
      type: "text" as const,
      prompt: `Раздел 3 · Find the common word\nВведите одно общее слово для двух выражений.\n1) ${markDottedBlank(removeLeadingNumber(first.text))}\n2) ${markDottedBlank(removeLeadingNumber(second.text))}`,
      options: [],
      acceptedAnswers: [],
      points: 1,
    };
    if (firstAnswers.length !== 1 || secondAnswers.length !== 1 || !firstAnswers[0] || !secondAnswers[0] || comparable(firstAnswers[0]) !== comparable(secondAnswers[0])) {
      questions.push(reviewQuestion(base, "Общее слово отсутствует в ключах или ответы для пары не совпадают."));
      counts.common++; unresolved.common++;
      continue;
    }
    questions.push({ ...base, correctAnswer: firstAnswers[0] });
    counts.common++;
  }
  if (unresolved.common) warnings.push(`${unresolved.common} общих слов отмечены для ручного ввода.`);
  if (commonPractice.length % 2) warnings.push("1 фрагмент Find the common word не добавлен: не найдена вторая часть пары.");

  const buildingPractice = blocksInSection(practice, p.four, p.five, 100);
  const buildingKeys = blocksInSection(keys, k.four, k.five, 100);
  for (const source of buildingPractice) {
    const answer = buildingKeys.find(block => block.number === source.number);
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    const base = {
      type: "text" as const,
      prompt: `Раздел 4 · Word building\nОбразуйте нужную форму слова в скобках.\n${markDottedBlank(removeLeadingNumber(source.text))}`,
      options: [],
      acceptedAnswers: [],
      points: 1,
    };
    if (matches.length !== 1 || !matches[0]) {
      questions.push(reviewQuestion(base, "Форма слова отсутствует в ключах или неоднозначна."));
      counts.building++; unresolved.building++;
      continue;
    }
    questions.push({ ...base, correctAnswer: matches[0] });
    counts.building++;
  }
  if (unresolved.building) warnings.push(`${unresolved.building} ответов Word building отмечены для ручного ввода.`);

  const usePassages = parseUseOfEnglishPassages(keys, k.five, true);
  const useRows = usePassages.reduce((total, passage) => total + passage.rows.length, 0);
  for (const passage of usePassages) {
    const text = clean(passage.lines.join(" "));
    for (const row of passage.rows) {
      if (row.options.length !== 5 || !text.match(new RegExp(`${row.number}\\s*\\.\\s*(?:\\.(?:\\s*\\.){2,}|…)`))) continue;
      const base = {
        type: "test" as const,
        prompt: `Раздел 5 · Use of English\nТекст ${passage.number}, пропуск ${row.number}.\n${markUseOfEnglishBlank(text, row.number)}`,
        options: row.options,
        acceptedAnswers: [],
        points: 1,
      };
      if (!row.correctAnswer) {
        questions.push(reviewQuestion(base, "Правильный вариант в строке ключей не выделен однозначно."));
        counts.use++; unresolved.use++;
        continue;
      }
      questions.push({ ...base, correctAnswer: row.correctAnswer });
      counts.use++;
    }
  }
  if (unresolved.use) warnings.push(`${unresolved.use} ответов Use of English отмечены для ручного выбора.`);
  if (counts.use < useRows) warnings.push(`${useRows - counts.use} строк Use of English не добавлены: вариант не связан с пропуском.`);

  if (Object.values(counts).some(count => count === 0)) throw new Error("Файл PREPOSITIONS DE распознан не полностью: каждый из пяти разделов должен содержать однозначно проверяемые задания.");
  return {
    title: "Prepositions DE",
    format: "PREPOSITIONS DE",
    questions,
    summary: `${questions.length} заданий: ${counts.slash} с выбором через /, ${counts.cards} пропусков, ${counts.common} пар, ${counts.building} Word building, ${counts.use} Use of English`,
    warnings,
  };
}

type CardBlock = Block & { card: number; order: number; cardReliable?: boolean };

function cardNumberedBlocks(document: PdfDocument) {
  const blocks: CardBlock[] = [];
  let card = 1;
  let cardReliable = false;
  for (const line of document.lines) {
    if (/^©?kate\.n\.eng/i.test(line.text)) continue;
    const cardMatch = line.text.match(/^\s*CARD\s+(\d{1,3})\b/i);
    if (cardMatch) { card = Number(cardMatch[1]); cardReliable = true; continue; }
    const item = questionStart(line.text);
    if (item) {
      blocks.push({ card, cardReliable, number: item.number, order: blocks.length, text: line.text, boldText: line.boldText, lines: [line] });
      continue;
    }
    const current = blocks.at(-1);
    if (!current || /^(?:REVISION|PREPOSITIONS|ARTICLES|COLLOCATIONS|A7-A8\b|THE WEATHER\b|TRAVELLING\b)/i.test(line.text)) continue;
    current.text = clean(`${current.text} ${line.text}`);
    current.boldText = clean(`${current.boldText} ${line.boldText}`);
    current.lines.push(line);
  }
  return blocks;
}

function blockIdentity(block: Pick<CardBlock, "card" | "number">) {
  return `${block.card}:${block.number}`;
}

function pairedCardBlocks(practice: PdfDocument, keys: PdfDocument) {
  const source = cardNumberedBlocks(practice);
  const answers = new Map(cardNumberedBlocks(keys).map(block => [blockIdentity(block), block]));
  return { source, answers };
}

function answerAlternatives(value: string) {
  const answers = value.split(/\s*\/\s*/).map(clean).filter(Boolean);
  return [...new Map(answers.map(answer => [comparable(answer), answer])).values()];
}

function zeroArticleVariant(value: string) {
  return clean(value.replace(/(?:^|\s)X(?=\s|$)/gi, " "));
}

function parseRevisionMultipleChoice(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  for (const sourceBlock of source) {
    const body = removeLeadingNumber(sourceBlock.text);
    const optionPattern = /([1-8])\)\s*/g;
    const matches = [...body.matchAll(optionPattern)];
    if (matches.length < 2) continue;
    const options = matches.map((match, index) => clean(body.slice((match.index ?? 0) + match[0].length, matches[index + 1]?.index ?? body.length)));
    const prompt = clean(body.slice(0, matches[0].index));
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    const correct = answerBlock ? genericCorrectOption(
      { number: String(sourceBlock.number), body, boldText: answerBlock.boldText, options: options.map((text, index) => ({ marker: String(index + 1), text })), prompt },
      { number: String(sourceBlock.number), body: removeLeadingNumber(answerBlock.text), boldText: answerBlock.boldText, options: [], prompt },
      undefined,
    ) : undefined;
    const base = { type: "test" as const, prompt: `Карточка ${sourceBlock.card} · вопрос ${sourceBlock.number}\n${prompt}`, options, acceptedAnswers: [], points: 1 };
    if (!correct) {
      skipped++;
      questions.push(reviewQuestion(base, "В ключах не найден один выделенный правильный вариант."));
      continue;
    }
    questions.push({ ...base, correctAnswer: correct.text });
  }
  if (!questions.length) throw new Error("Не удалось определить выделенные ответы в карточках REVISION.");
  return {
    title: genericTitle(filename), format: "REVISION CARDS", questions,
    summary: `${questions.length} вопросов из ${new Set(source.map(block => block.card)).size} карточек`,
    warnings: skipped ? [`${skipped} ответов не определены однозначно и отмечены для ручного выбора.`] : [],
  } satisfies PdfImportResult;
}

function parseErrorFragmentCards(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  const failed: string[] = [];
  for (const sourceBlock of source) {
    if (!(sourceBlock.text.match(/\([1-5]\)/g) ?? []).length) continue;
    const markers = markedFragmentNumbers(answers.get(blockIdentity(sourceBlock)));
    if (!markers || markers.size !== 1) {
      skipped++;
      failed.push(blockIdentity(sourceBlock));
      questions.push(reviewQuestion({
        type: "test",
        prompt: `Карточка ${sourceBlock.card} · Найдите ошибочный фрагмент.\n${removeLeadingNumber(sourceBlock.text)}`,
        options: ["1", "2", "3", "4", "5"],
        acceptedAnswers: [],
        points: 1,
      }, "Ключ не выделяет один ошибочный фрагмент. Выберите номер вручную."));
      continue;
    }
    const marker = [...markers][0];
    questions.push({
      type: "test",
      prompt: `Карточка ${sourceBlock.card} · Найдите ошибочный фрагмент.\n${removeLeadingNumber(sourceBlock.text)}`,
      correctAnswer: marker,
      options: ["1", "2", "3", "4", "5"],
      acceptedAnswers: [], points: 1,
    });
  }
  if (!questions.length) throw new Error("Не удалось определить ошибочные фрагменты A7-A8.");
  return {
    title: genericTitle(filename), format: "A7-A8 REVISION", questions,
    summary: `${questions.length} вопросов из ${new Set(source.map(block => block.card)).size} карточек`,
    warnings: skipped ? [`${skipped} ответов не определены однозначно и отмечены для ручного выбора (${failed.join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

function parseArticlesOdd(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  for (const sourceBlock of source) {
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    const original = removeLeadingNumber(sourceBlock.text);
    const base = {
      type: "text" as const,
      prompt: `Карточка ${sourceBlock.card} · Исправьте фрагмент с артиклем. Если ошибки нет, введите OK.\n${original}`,
      options: [],
      acceptedAnswers: [],
      points: 1,
    };
    if (!answerBlock) {
      skipped++;
      questions.push(reviewQuestion(base, "В ключах не найдено соответствующее исправление или отметка об отсутствии ошибки."));
      continue;
    }
    const corrected = removeLeadingNumber(answerBlock.text);
    const changed = comparable(original) !== comparable(corrected);
    const marked = clean(answerBlock.boldText.replace(/^\d{1,3}\.\s*/, ""));
    if (changed && !marked) {
      skipped++;
      questions.push(reviewQuestion(base, "Исправленное предложение найдено, но исправленный фрагмент не выделен однозначно."));
      continue;
    }
    const acceptedAnswers = changed
      ? [zeroArticleVariant(marked), marked.replace(/\bX\b/gi, "-")].filter(value => value && comparable(value) !== comparable(marked))
      : ["верно", "правильно", "ошибки нет"];
    questions.push({
      ...base,
      correctAnswer: changed ? marked : "OK",
      acceptedAnswers,
    });
  }
  if (!questions.length) throw new Error("Не удалось сопоставить предложения ARTICLES ODD с ключами.");
  return {
    title: genericTitle(filename), format: "ARTICLES ODD", questions,
    summary: `${questions.length} предложений из ${new Set(source.map(block => block.card)).size} карточек`,
    warnings: skipped ? [`${skipped} исправлений не определены однозначно и отмечены для ручного ввода.`] : [],
  } satisfies PdfImportResult;
}

function dottedQuestionsFromBlocks(
  source: CardBlock[], answers: Map<string, CardBlock>, promptPrefix: (block: CardBlock, blank: number) => string,
) {
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  const failed: string[] = [];
  for (const sourceBlock of source) {
    const blankCount = (sourceBlock.text.match(dottedBlankPattern) ?? []).length;
    if (!blankCount) continue;
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    const matches = answerBlock ? matchDottedAnswers(sourceBlock.text, answerBlock.text) : [];
    const promptFor = (index: number) => `${promptPrefix(sourceBlock, index)}\n${markDottedBlank(removeLeadingNumber(sourceBlock.text), index)}`;
    if (matches.length !== blankCount) {
      skipped += blankCount;
      failed.push(`${sourceBlock.card}:${sourceBlock.number}`);
      for (let index = 0; index < blankCount; index++) {
        questions.push(reviewQuestion({ type: "text", prompt: promptFor(index), options: [], acceptedAnswers: [], points: 1 }, "Ответ для этого пропуска отсутствует или неоднозначен."));
      }
      continue;
    }
    matches.forEach((rawAnswer, index) => {
      const alternatives = answerAlternatives(rawAnswer);
      const correctAnswer = alternatives[0];
      if (!correctAnswer) {
        skipped++;
        failed.push(`${sourceBlock.card}:${sourceBlock.number}`);
        questions.push(reviewQuestion({ type: "text", prompt: promptFor(index), options: [], acceptedAnswers: [], points: 1 }, "Ответ для этого пропуска отсутствует или неоднозначен."));
        return;
      }
      const acceptedAnswers = alternatives.slice(1);
      if (/^X$/i.test(correctAnswer)) acceptedAnswers.push("-", "—", "без предлога", "без артикля", "ничего");
      questions.push({
        type: "text",
        prompt: promptFor(index),
        correctAnswer, options: [], acceptedAnswers, points: 1,
      });
    });
  }
  return { questions, skipped, failed };
}

function parseSimpleDottedPair(practice: PdfDocument, keys: PdfDocument, filename: string, format: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const { questions, skipped, failed } = dottedQuestionsFromBlocks(source, answers, block => `Задание ${block.number} · заполните пропуск.`);
  if (!questions.length) throw new Error(`Не удалось сопоставить пропуски с ответами в ${format}.`);
  return {
    title: genericTitle(filename), format, questions, summary: `${questions.length} пропусков распознано`,
    warnings: skipped ? [`${skipped} ответов не определены однозначно и отмечены для ручного ввода (задания ${[...new Set(failed)].join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

function parseCommonWordPair(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  const failed: number[] = [];
  for (const sourceBlock of source) {
    const blankCount = (sourceBlock.text.match(dottedBlankPattern) ?? []).length;
    if (blankCount < 2) continue;
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    const matches = answerBlock ? matchDottedAnswers(sourceBlock.text, answerBlock.text) : [];
    const normalized = [...new Map(matches.filter(Boolean).map(answer => [comparable(answer), answer])).values()];
    const base = {
      type: "text" as const,
      prompt: `Задание ${sourceBlock.number} · Введите одно общее слово для двух предложений.\n${removeLeadingNumber(sourceBlock.text).replace(dottedBlankPattern, "[____]")}`,
      options: [], acceptedAnswers: [], points: 1,
    };
    if (matches.length !== blankCount || normalized.length !== 1) {
      skipped++;
      failed.push(sourceBlock.number);
      questions.push(reviewQuestion(base, "Общее слово отсутствует в ключах или ответы для пропусков не совпадают."));
      continue;
    }
    questions.push({ ...base, correctAnswer: normalized[0] });
  }
  if (!questions.length) throw new Error("Не удалось определить общие слова B7-B8.");
  return {
    title: genericTitle(filename), format: "B7-B8 COMMON WORD", questions, summary: `${questions.length} пар предложений распознано`,
    warnings: skipped ? [`${skipped} общих слов требуют ручного ввода (задания ${failed.join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

function parseInlineSlashOptionsPair(practice: PdfDocument, keys: PdfDocument, filename: string, format: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const questions: ImportedQuestion[] = [];
  const failed: number[] = [];
  for (const sourceBlock of source) {
    const body = removeLeadingNumber(sourceBlock.text);
    const parts = body.split(/\s*\/\s*/);
    const first = parts[0] ?? "";
    const last = parts.at(-1) ?? "";
    const firstOption = first.match(/([\p{L}][\p{L}'’-]*)\s*$/u);
    const lastOption = last.match(/^\s*([\p{L}][\p{L}'’-]*)/u);
    if (parts.length < 2 || parts.length > 8 || !firstOption || !lastOption) { failed.push(sourceBlock.number); continue; }
    const options = [firstOption[1], ...parts.slice(1, -1).map(clean), lastOption[1]];
    if (options.some(option => !option || /\s/.test(option))) { failed.push(sourceBlock.number); continue; }
    const prefix = first.slice(0, firstOption.index);
    const suffix = last.slice((lastOption.index ?? 0) + lastOption[0].length);
    const base = {
      type: "test" as const,
      prompt: `Задание ${sourceBlock.number} · Выберите подходящее слово.\n${clean(`${prefix}[____]${suffix}`)}`,
      options,
      acceptedAnswers: [],
      points: 1,
    };
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    const marked = answerBlock ? options.filter(option => boldContainsChoice(answerBlock.boldText, option)) : [];
    if (marked.length !== 1) {
      failed.push(sourceBlock.number);
      questions.push(reviewQuestion(base, "Правильный вариант в ключах отсутствует или выделен неоднозначно."));
      continue;
    }
    questions.push({ ...base, correctAnswer: marked[0] });
  }
  if (!questions.length) throw new Error(`Не удалось определить варианты и выделенные ответы в ${format}.`);
  return {
    title: genericTitle(filename), format, questions, summary: `${questions.length} вопросов с выбором ответа распознано`,
    warnings: failed.length ? [`${failed.length} ответов или структур вопросов требуют ручной проверки (задания ${failed.join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

type ColumnCardBlock = CardBlock & { column: number; columnTitle: string };

function threeColumnCardBlocks(document: PdfDocument) {
  const titles = ["PREPOSITIONS", "ARTICLES", "COLLOCATIONS"];
  const headerStarts = titles.map(title => document.lines
    .flatMap(line => line.runs)
    .find(run => run.text.toUpperCase().includes(title))?.x);
  const itemStarts: number[] = [];
  for (const line of document.lines) {
    for (const run of line.runs) {
      if (!/^\s*\d{1,3}\.\s*/.test(run.text)) continue;
      if (!itemStarts.some(value => Math.abs(value - run.x) < 18)) itemStarts.push(run.x);
    }
  }
  itemStarts.sort((a, b) => a - b);
  const starts = headerStarts.every(value => value !== undefined) ? headerStarts as number[] : [];
  if (itemStarts.length < 3 && starts.length < 3) return [];
  const anchors = itemStarts.length >= 3 ? itemStarts : starts;
  const boundaries = [anchors[1] - 10, anchors[2] - 10];
  const blocks: ColumnCardBlock[] = [];
  let card = 0;
  const current: Array<ColumnCardBlock | null> = [null, null, null];
  for (const line of document.lines) {
    const cardMatch = line.text.match(/^\s*CARD\s+(\d{1,3})\b/i);
    if (cardMatch) { card = Number(cardMatch[1]); current.fill(null); continue; }
    if (!card || /^©?kate\.n\.eng/i.test(line.text) || (/PREPOSITIONS/i.test(line.text) && /ARTICLES/i.test(line.text))) continue;
    for (let column = 0; column < 3; column++) {
      const runs = line.runs.filter(run => column === 0 ? run.x < boundaries[0] : column === 1 ? run.x >= boundaries[0] && run.x < boundaries[1] : run.x >= boundaries[1]);
      if (!runs.length) continue;
      const text = clean(runs.map(run => run.text).join(" "));
      const boldText = clean(runs.filter(run => run.bold).map(run => run.text).join(" "));
      const itemMatch = text.match(/^\s*(\d{1,3})\s*\.\s*(.+)/);
      const pseudoLine: PdfLine = { ...line, text, boldText, runs };
      if (itemMatch) {
        const block: ColumnCardBlock = { card, column, columnTitle: titles[column], number: Number(itemMatch[1]), order: blocks.length, text, boldText, lines: [pseudoLine] };
        blocks.push(block); current[column] = block;
      } else if (current[column]) {
        current[column]!.text = clean(`${current[column]!.text} ${text}`);
        current[column]!.boldText = clean(`${current[column]!.boldText} ${boldText}`);
        current[column]!.lines.push(pseudoLine);
      }
    }
  }
  return blocks;
}

function isThreeColumnRevision(practice: PdfDocument, keys: PdfDocument) {
  const lines = [...practice.lines, ...keys.lines];
  const text = lines.map(line => line.text).join("\n").toUpperCase();
  return ["PREPOSITIONS", "ARTICLES", "COLLOCATIONS"].every(title => text.includes(title))
    && lines.some(line => /^\s*CARD\s+\d{1,3}\b/i.test(line.text));
}

function parseThreeColumnRevision(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const source = threeColumnCardBlocks(practice);
  const answerBlocks = threeColumnCardBlocks(keys);
  const identity = (block: ColumnCardBlock) => `${block.card}:${block.column}:${block.number}`;
  const answers = new Map(answerBlocks.map(block => [identity(block), block]));
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  const failed: string[] = [];
  for (const sourceBlock of source) {
    const blankCount = (sourceBlock.text.match(dottedBlankPattern) ?? []).length;
    if (!blankCount) continue;
    const answerBlock = answers.get(identity(sourceBlock));
    let matches = answerBlock ? matchDottedAnswers(sourceBlock.text, answerBlock.text) : [];
    if (matches.length !== blankCount && answerBlock) {
      const uppercase = answerBlock.text.match(/\b(?:[A-Z]{1,}(?:\/[A-Z]+)*)\b/g)?.filter(value => value !== "I") ?? [];
      if (uppercase.length === blankCount) matches = uppercase;
    }
    const promptFor = (index: number) => `Карточка ${sourceBlock.card} · ${sourceBlock.columnTitle} · ${sourceBlock.number}\n${markDottedBlank(removeLeadingNumber(sourceBlock.text), index)}`;
    if (matches.length !== blankCount) {
      skipped += blankCount;
      failed.push(identity(sourceBlock));
      for (let index = 0; index < blankCount; index++) {
        questions.push(reviewQuestion({ type: "text", prompt: promptFor(index), options: [], acceptedAnswers: [], points: 1 }, "Ключ для этого пропуска отсутствует или не сопоставился однозначно."));
      }
      continue;
    }
    matches.forEach((rawAnswer, index) => {
      const alternatives = answerAlternatives(rawAnswer);
      if (!alternatives.length) {
        skipped++;
        failed.push(identity(sourceBlock));
        questions.push(reviewQuestion({ type: "text", prompt: promptFor(index), options: [], acceptedAnswers: [], points: 1 }, "Ключ для этого пропуска пуст или неоднозначен."));
        return;
      }
      questions.push({
        type: "text",
        prompt: promptFor(index),
        correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1,
      });
    });
  }
  if (!questions.length) throw new Error("Не удалось прочитать трёхколоночные карточки REVISION.");
  return {
    title: genericTitle(filename), format: "REVISION 3-COLUMN", questions, summary: `${questions.length} пропусков распознано`,
    warnings: skipped ? [`${skipped} ответов требуют ручного ввода: ключ не сопоставлен (${[...new Set(failed)].join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

function prepositionsSSections(document: PdfDocument) {
  return {
    slash: sectionIndex(document.lines, /Choose the correct option/i),
    conversation: sectionIndex(document.lines, /Read the conversation and find\s+14\s+mistakes/i),
    cards: sectionIndex(document.lines, /B1\s*-\s*B3\s+Insert the right preposition/i),
    building: sectionIndex(document.lines, /B19\s*-\s*B22\b/i),
    common: sectionIndex(document.lines, /B7\s*-\s*B8\b/i),
    use: sectionIndex(document.lines, /A9\s*-\s*A12\b/i),
  };
}

function assertOrderedSections(sections: Record<string, number>, format: string) {
  const entries = Object.entries(sections);
  if (entries.some(([, index]) => index < 0) || entries.some(([, index], position) => position > 0 && index <= entries[position - 1][1])) {
    throw new Error(`В ${format} не найдены все разделы в ожидаемом порядке.`);
  }
}

function conversationCorrections(lines: PdfLine[], start: number, end: number) {
  const corrections: Array<{ prompt: string; answer: string }> = [];
  const pattern = /([\p{L}’'-]+)[!?.,]*\s*\(\s*([\p{L}’'-]+(?:\s+[\p{L}’'-]+)*)\s*\)/gu;
  const conversation = clean(lines.slice(start + 1, end).map(line => line.text).join(" "));
  for (const match of conversation.matchAll(pattern)) {
    const matchIndex = match.index ?? 0;
    const contextStart = Math.max(0, conversation.lastIndexOf(".", Math.max(0, matchIndex - 1)) + 1);
    const nextStop = conversation.indexOf(".", matchIndex + match[0].length);
    const contextEnd = nextStop < 0 ? conversation.length : nextStop + 1;
    const context = clean(conversation.slice(contextStart, contextEnd).replace(/\s*\(\s*[\p{L}’'-]+(?:\s+[\p{L}’'-]+)*\s*\)/gu, ""));
    corrections.push({ prompt: `Исправьте слово или выражение «${match[1]}».\n${context}`, answer: clean(match[2]) });
  }
  return corrections;
}

function markBlankByOccurrence(text: string, target: number) {
  let occurrence = -1;
  return text.replace(/([1-8])\s*\.\s*(?:\.(?:\s*\.){2,}|…+)/g, () => (++occurrence === target ? "[____]" : "…"));
}

function parsePrepositionsS(practice: PdfDocument, keys: PdfDocument) {
  const p = prepositionsSSections(practice);
  const k = prepositionsSSections(keys);
  assertOrderedSections(p, "файле PREPOSITIONS S с заданиями");
  assertOrderedSections(k, "файле PREPOSITIONS S с ключами");
  const questions: ImportedQuestion[] = [];
  const warnings: string[] = [];
  const counts = { slash: 0, conversation: 0, cards: 0, building: 0, common: 0, use: 0 };
  const unresolved = { slash: 0, cards: 0, building: 0, common: 0, use: 0 };

  const slashPractice = blocksInSection(practice, p.slash, p.conversation, 40);
  const slashKeys = blocksInSection(keys, k.slash, k.conversation, 40);
  for (const source of slashPractice) {
    const question = slashQuestion(source, slashKeys.find(block => block.number === source.number));
    if (question) { questions.push({ ...question, prompt: question.prompt.replace("Раздел 1 · Choose the best option", "Раздел 1 · Choose the correct option") }); counts.slash++; continue; }
    const review = slashReviewQuestion(source, "Choose the correct option");
    if (review) { questions.push(review); counts.slash++; unresolved.slash++; }
  }
  if (unresolved.slash) warnings.push(`${unresolved.slash} slash-ответов отмечены для ручного выбора.`);
  if (counts.slash < slashPractice.length) warnings.push(`${slashPractice.length - counts.slash} slash-заданий не добавлены: структуру вариантов не удалось определить.`);

  const corrections = conversationCorrections(keys.lines, k.conversation, k.cards);
  for (const correction of corrections) {
    questions.push({ type: "text", prompt: `Раздел 2 · Исправьте ошибку в диалоге.\n${correction.prompt}`, correctAnswer: correction.answer, options: [], acceptedAnswers: [], points: 1 });
    counts.conversation++;
  }

  const cardPractice = cardItems(practice, p.cards, p.building);
  const cardKeys = cardItems(keys, k.cards, k.building);
  for (const source of cardPractice) {
    const answer = cardKeys.find(item => item.card === source.card && item.number === source.number);
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    const base = { type: "text" as const, prompt: `Раздел 3 · Карточка ${source.card}, предложение ${source.number}.\n${markDottedBlank(removeLeadingNumber(source.text))}`, options: [], acceptedAnswers: [], points: 1 };
    const alternatives = matches.length === 1 ? answerAlternatives(matches[0]) : [];
    if (!alternatives.length) {
      questions.push(reviewQuestion(base, "Предлог для этого пропуска отсутствует в ключах или неоднозначен."));
      counts.cards++; unresolved.cards++;
      continue;
    }
    questions.push({ ...base, correctAnswer: alternatives[0], acceptedAnswers: alternatives.slice(1) });
    counts.cards++;
  }
  if (unresolved.cards) warnings.push(`${unresolved.cards} карточек B1-B3 отмечены для ручного ввода.`);

  const buildingPractice = blocksInSection(practice, p.building, p.common, 30);
  const buildingKeys = blocksInSection(keys, k.building, k.common, 30);
  for (const source of buildingPractice) {
    const answer = buildingKeys.find(block => block.number === source.number);
    const blankCount = (source.text.match(dottedBlankPattern) ?? []).length;
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    const promptFor = (index: number) => `Раздел 4 · Word building · задание ${source.number}.\n${markDottedBlank(removeLeadingNumber(source.text), index)}`;
    if (matches.length !== blankCount) {
      for (let index = 0; index < blankCount; index++) {
        questions.push(reviewQuestion({ type: "text", prompt: promptFor(index), options: [], acceptedAnswers: [], points: 1 }, "Форма слова отсутствует в ключах или не сопоставилась однозначно."));
        counts.building++; unresolved.building++;
      }
      continue;
    }
    matches.forEach((rawAnswer, index) => {
      const alternatives = answerAlternatives(rawAnswer);
      if (!alternatives.length) {
        questions.push(reviewQuestion({ type: "text", prompt: promptFor(index), options: [], acceptedAnswers: [], points: 1 }, "Форма слова отсутствует в ключах или неоднозначна."));
        counts.building++; unresolved.building++;
        return;
      }
      questions.push({
        type: "text", prompt: promptFor(index),
        correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1,
      });
      counts.building++;
    });
  }
  const expectedBuilding = buildingPractice.reduce((total, block) => total + (block.text.match(dottedBlankPattern) ?? []).length, 0);
  if (unresolved.building) warnings.push(`${unresolved.building} пропусков Word building отмечены для ручного ввода.`);
  if (counts.building < expectedBuilding) warnings.push(`${expectedBuilding - counts.building} пропусков Word building не добавлены: границы не определены.`);

  const commonPractice = blocksInSection(practice, p.common, p.use, 20);
  const commonKeys = blocksInSection(keys, k.common, k.use, 20);
  for (const source of commonPractice) {
    const blankCount = (source.text.match(dottedBlankPattern) ?? []).length;
    if (blankCount < 2) continue;
    const answer = commonKeys.find(block => block.number === source.number);
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    const normalized = [...new Map(matches.filter(Boolean).map(value => [comparable(value), value])).values()];
    const base = { type: "text" as const, prompt: `Раздел 5 · B7-B8 · Введите общее слово.\n${removeLeadingNumber(source.text).replace(dottedBlankPattern, "[____]")}`, options: [], acceptedAnswers: [], points: 1 };
    if (matches.length !== blankCount || normalized.length !== 1) {
      questions.push(reviewQuestion(base, "Общее слово отсутствует в ключах или ответы для пропусков не совпадают."));
      counts.common++; unresolved.common++;
      continue;
    }
    questions.push({ ...base, correctAnswer: normalized[0] });
    counts.common++;
  }
  if (unresolved.common) warnings.push(`${unresolved.common} пар B7-B8 отмечены для ручного ввода.`);

  const passages = parseUseOfEnglishPassages(keys, k.use, true);
  for (const passage of passages) {
    const text = clean(passage.lines.join(" "));
    passage.rows.forEach((row, index) => {
      if (row.options.length !== 5) return;
      const base = { type: "test" as const, prompt: `Раздел 6 · A9-A12 · Текст ${passage.number}, пропуск ${index + 1}.\n${markBlankByOccurrence(text, index)}`, options: row.options, acceptedAnswers: [], points: 1 };
      if (!row.correctAnswer) {
        questions.push(reviewQuestion(base, "Правильный вариант в строке ключей не выделен однозначно."));
        counts.use++; unresolved.use++;
        return;
      }
      questions.push({ ...base, correctAnswer: row.correctAnswer });
      counts.use++;
    });
  }
  if (unresolved.use) warnings.push(`${unresolved.use} ответов A9-A12 отмечены для ручного выбора.`);

  if (Object.values(counts).some(count => count === 0)) throw new Error("PREPOSITIONS S распознан не полностью: один из разделов не содержит надёжно определяемых ответов.");
  return {
    title: "Prepositions S", format: "PREPOSITIONS S", questions,
    summary: `${questions.length} заданий: ${counts.slash} slash, ${counts.conversation} исправлений, ${counts.cards} карточек, ${counts.building} Word building, ${counts.common} B7-B8, ${counts.use} A9-A12`,
    warnings,
  } satisfies PdfImportResult;
}

type ExamBlock = { label: string; section: "A" | "B"; number: number; text: string; boldText: string; lines: PdfLine[]; start: number };

function normalizeExamLetter(value: string): "A" | "B" {
  return /[BВ]/i.test(value) ? "B" : "A";
}

function examBlockStart(value: string) {
  return value.match(/^\s*([AАBВ])\s*(\d{1,2})\s*\.\s*(.*)/i);
}

function examBlocks(document: PdfDocument) {
  const blocks: ExamBlock[] = [];
  for (let index = 0; index < document.lines.length; index++) {
    const line = document.lines[index];
    const match = examBlockStart(line.text);
    if (match) {
      const section = normalizeExamLetter(match[1]);
      const number = Number(match[2]);
      const text = clean(match[3]);
      blocks.push({ label: `${section}${number}`, section, number, text, boldText: line.boldText, lines: [{ ...line, text }], start: index });
    } else if (blocks.length) {
      const current = blocks.at(-1)!;
      current.text = clean(`${current.text} ${line.text}`);
      current.boldText = clean(`${current.boldText} ${line.boldText}`);
      current.lines.push(line);
    }
  }
  return blocks;
}

function optionsFromBody(body: string) {
  const pattern = /(?:^|\s)([1-8])[).]\s*/g;
  const matches = [...body.matchAll(pattern)];
  if (matches.length < 2 || matches.length > 8) return { prompt: body, options: [] as GenericOption[] };
  const options = matches.map((match, index) => ({
    marker: match[1],
    text: clean(body.slice((match.index ?? 0) + match[0].length, matches[index + 1]?.index ?? body.length)),
  })).filter(option => option.text);
  return { prompt: clean(body.slice(0, matches[0].index)), options };
}

function examSharedContext(document: PdfDocument, label: string, startPattern: RegExp) {
  const end = document.lines.findIndex(line => examBlockStart(line.text)?.[0] && `${normalizeExamLetter(examBlockStart(line.text)![1])}${Number(examBlockStart(line.text)![2])}` === label);
  if (end < 0) return "";
  let start = -1;
  for (let index = end - 1; index >= 0; index--) {
    if (startPattern.test(document.lines[index].text)) { start = index; break; }
  }
  return start < 0 ? "" : clean(document.lines.slice(start + 1, end).map(line => line.text).join(" "));
}

function parseExamRt(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const source = examBlocks(practice);
  const answers = new Map(examBlocks(keys).map(block => [block.label, block]));
  const questions: ImportedQuestion[] = [];
  const warnings: string[] = [];
  let unresolved = 0;
  const contextA1 = examSharedContext(practice, "A1", /Прочитайте текст.*Выберите/i);
  const contextA9 = examSharedContext(practice, "A9", /Прочитайте текст.*Выберите/i);
  const contextA15 = examSharedContext(practice, "A15", /^NOTTING HILL CARNIVAL/i);

  for (const block of source.filter(item => item.section === "A" && item.number <= 18)) {
    const answerBlock = answers.get(block.label);
    if (block.number === 7 || block.number === 8) {
      const marker = answerBlock ? markedFragmentNumber({ number: block.number, text: answerBlock.text, boldText: answerBlock.boldText, lines: answerBlock.lines }) : "";
      const base = { type: "test" as const, prompt: `${block.label} · Найдите ошибочный фрагмент.\n${block.text}`, options: ["1", "2", "3", "4", "5"], acceptedAnswers: [], points: 1 };
      if (marker) questions.push({ ...base, correctAnswer: marker });
      else {
        questions.push(reviewQuestion(base, `Ключ не выделяет один ошибочный фрагмент для ${block.label}.`));
        unresolved++;
      }
      continue;
    }
    const parsed = optionsFromBody(block.text);
    if (parsed.options.length < 2) continue;
    const genericBlock: GenericQuestionBlock = { number: String(block.number), body: block.text, boldText: answerBlock?.boldText ?? "", options: parsed.options, prompt: parsed.prompt };
    const correct = answerBlock ? genericCorrectOption(genericBlock, { ...genericBlock, body: answerBlock.text, boldText: answerBlock.boldText }, undefined) : undefined;
    const shared = block.number <= 4 ? contextA1 : block.number >= 9 && block.number <= 12 ? contextA9 : block.number >= 15 ? contextA15 : "";
    const prompt = [parsed.prompt || `Выберите правильный вариант для ${block.label}.`, shared].filter(Boolean).join("\n");
    const base = { type: "test" as const, prompt: `${block.label} · ${prompt}`, options: parsed.options.map(option => option.text), acceptedAnswers: [], points: 1 };
    if (correct) questions.push({ ...base, correctAnswer: correct.text });
    else {
      questions.push(reviewQuestion(base, `Правильный вариант для ${block.label} не определён однозначно.`));
      unresolved++;
    }
  }

  for (const block of source.filter(item => item.section === "B" && item.number >= 1 && item.number <= 6)) {
    const answerBlock = answers.get(block.label);
    const matches = answerBlock ? matchDottedAnswers(block.text, answerBlock.text) : [];
    const blankCount = (block.text.match(dottedBlankPattern) ?? []).length;
    if (blankCount !== 1) continue;
    const alternatives = matches.length === 1 ? answerAlternatives(matches[0]) : [];
    const base = { type: "text" as const, prompt: `${block.label} · Заполните пропуск.\n${markDottedBlank(block.text)}`, options: [], acceptedAnswers: alternatives.slice(1), points: 1 };
    if (alternatives[0]) questions.push({ ...base, correctAnswer: alternatives[0] });
    else {
      questions.push(reviewQuestion(base, `Ответ для ${block.label} отсутствует или не сопоставился с ключом.`));
      unresolved++;
    }
  }

  for (const block of source.filter(item => item.section === "B" && (item.number === 7 || item.number === 8))) {
    const answerBlock = answers.get(block.label);
    const matches = answerBlock ? matchDottedAnswers(block.text, answerBlock.text) : [];
    const normalized = [...new Map(matches.map(value => [comparable(value), value])).values()];
    const blankCount = (block.text.match(dottedBlankPattern) ?? []).length;
    if (blankCount < 2) continue;
    const base = { type: "text" as const, prompt: `${block.label} · Введите одно общее слово.\n${block.text.replace(dottedBlankPattern, "[____]")}`, options: [], acceptedAnswers: [], points: 1 };
    if (matches.length === blankCount && normalized.length === 1) questions.push({ ...base, correctAnswer: normalized[0] });
    else {
      questions.push(reviewQuestion(base, `Одно общее слово для ${block.label} не найдено однозначно.`));
      unresolved++;
    }
  }

  for (const block of source.filter(item => item.section === "B" && item.number >= 9 && item.number <= 18)) {
    const answerBlock = answers.get(block.label);
    const marked = clean(answerBlock?.lines[0]?.boldText.replace(new RegExp(`^[BВ]\\s*${block.number}\\s*\\.?`, "i"), "") ?? "");
    const base = { type: "text" as const, prompt: `${block.label} · Выпишите одно лишнее слово.\n${block.text}`, options: [], acceptedAnswers: [], points: 1 };
    if (marked) questions.push({ ...base, correctAnswer: marked });
    else {
      questions.push(reviewQuestion(base, `Лишнее слово для ${block.label} не выделено в ключе.`));
      unresolved++;
    }
  }

  const wordBuildingText = plain(keys.text);
  const firstBuildingMarker = practice.text.search(/\(\s*[BВ]\s*19\s*\)/iu);
  const legacyBuildingStart = practice.text.search(/Nowadays museums/i);
  const buildingStart = legacyBuildingStart >= 0 ? legacyBuildingStart : Math.max(0, firstBuildingMarker - 350);
  const wordBuildingPrompt = clean(practice.text.slice(buildingStart));
  for (let number = 19; number <= 22; number++) {
    const sourceMarker = new RegExp(`\\(\\s*[BВ]\\s*${number}\\s*\\)`, "iu");
    if (!sourceMarker.test(wordBuildingPrompt)) continue;
    const answerAfterStem = new RegExp(`\\(\\s*[BВ]\\s*${number}\\s*\\)\\s*\\(\\s*[^)]+\\)\\s*([\\p{L}/-]+)`, "iu");
    const answerBeforeStem = new RegExp(`\\(\\s*[BВ]\\s*${number}\\s*\\)\\s*([\\p{L}/-]+)\\s*\\(\\s*[^)]+\\)`, "iu");
    const rawAnswer = wordBuildingText.match(answerAfterStem)?.[1] ?? wordBuildingText.match(answerBeforeStem)?.[1] ?? "";
    const alternatives = answerAlternatives(rawAnswer);
    const base = {
      type: "text" as const,
      prompt: `B${number} · Образуйте однокоренное слово.\n${wordBuildingPrompt.replace(new RegExp(`(\\(\\s*[BВ]\\s*${number}\\s*\\))\\s*(?:\\.\\s*){3,}`, "iu"), "$1 [____]")}`,
      options: [], acceptedAnswers: alternatives.slice(1), points: 1,
    };
    if (alternatives[0]) questions.push({ ...base, correctAnswer: alternatives[0] });
    else {
      questions.push(reviewQuestion(base, `Ответ Word building для B${number} отсутствует в ключе.`));
      unresolved++;
    }
  }

  const expected = 40;
  if (!questions.length) throw new Error("Не удалось сопоставить задания теста-аналога РТ с ключами.");
  if (unresolved) warnings.push(`${unresolved} ответов теста-аналога РТ отмечены для ручного ввода.`);
  if (questions.length < expected) warnings.push(`${expected - questions.length} фрагментов РТ не добавлены: границы самого вопроса не удалось определить надёжно.`);
  return { title: genericTitle(filename), format: "ТЕСТ-АНАЛОГ РТ", questions, summary: `${questions.length} из ${expected} заданий распознано`, warnings } satisfies PdfImportResult;
}

type GenericQuestionBlock = { number: string; body: string; boldText: string; options: GenericOption[]; prompt: string };

function genericQuestionBlocks(document: PdfDocument) {
  const rawBlocks: Array<{ number: string; lines: PdfLine[] }> = [];
  for (const line of document.lines) {
    const start = questionStart(line.text);
    if (start) {
      rawBlocks.push({ number: String(start.number), lines: [{ ...line, text: start.body }] });
    } else if (rawBlocks.length) {
      rawBlocks[rawBlocks.length - 1].lines.push(line);
    }
  }

  return rawBlocks.map(block => {
    const body = clean(block.lines.map(line => line.text).join(" "));
    const boldText = clean(block.lines.map(line => line.boldText).filter(Boolean).join(" "));
    const parsed = parseInlineOptions(body);
    return { number: block.number, body, boldText, options: parsed.options, prompt: parsed.prompt };
  }).filter(block => block.prompt && block.options.length >= 2 && block.options.length <= 8);
}

function genericAnswerMap(document: PdfDocument) {
  const candidates = new Map<string, Set<string>>();
  for (const line of document.lines) {
    const source = plain(line.text);
    const explicitHeader = /^\s*(?:answers?|keys?|ответы?|ключи?)\b/i.test(source);
    const body = source.replace(/^\s*(?:answers?|keys?|ответы?|ключи?)\s*[:.-]?\s*/i, "");
    const pattern = /(?:^|\s)(\d{1,3})\s*(?:[.):]|[-–—]|\s)\s*(?:\(([A-HА-З]|\d{1,2})\)|\[([A-HА-З]|\d{1,2})\]|([A-HА-З]|\d{1,2}))(?=\s|[,;]|$)/giu;
    const matches = [...body.matchAll(pattern)];
    if (!matches.length) continue;
    const residue = body.replace(pattern, " ").replace(/[\p{P}\p{S}\s]+/gu, "");
    if (residue || (!explicitHeader && matches.length === 1 && clean(body) !== clean(matches[0][0]))) continue;
    for (const match of matches) {
      const number = String(Number(match[1]));
      const marker = (match[2] ?? match[3] ?? match[4]).toUpperCase();
      const values = candidates.get(number) ?? new Set<string>();
      values.add(marker);
      candidates.set(number, values);
    }
  }
  const answers = new Map<string, string>();
  for (const [number, values] of candidates) if (values.size === 1) answers.set(number, [...values][0]);
  return answers;
}

function genericCorrectOption(block: GenericQuestionBlock, keyBlock: GenericQuestionBlock | undefined, compactAnswer: string | undefined) {
  if (compactAnswer) {
    const marked = block.options.find(option => option.marker === compactAnswer.toUpperCase());
    if (marked) return marked;
  }
  if (!keyBlock) return undefined;
  const explicit = keyBlock.body.match(/(?:answer|ответ|key)\s*[:.-]\s*([A-HА-З]|\d{1,2})\b/i)?.[1];
  if (explicit) {
    const marked = block.options.find(option => option.marker === explicit.toUpperCase());
    if (marked) return marked;
  }
  const bold = normalizeTestOption(keyBlock.boldText);
  if (!bold) return undefined;
  const markedMatches = block.options.filter(option => {
    const text = normalizeTestOption(option.text);
    const forms = [
      normalizeTestOption(`${option.marker}) ${option.text}`),
      normalizeTestOption(`(${option.marker}) ${option.text}`),
      normalizeTestOption(`[${option.marker}] ${option.text}`),
    ];
    return bold === text || forms.some(form => bold === form || bold.includes(form));
  });
  if (markedMatches.length === 1) return markedMatches[0];
  if (markedMatches.length > 1) return undefined;
  const exactBold = clean(keyBlock.boldText.replace(/^\s*[AАBВ]?\s*\d{1,3}\s*[.):]?\s*/i, ""));
  const matches = block.options.filter(option => normalizeTestOption(option.text) === normalizeTestOption(exactBold));
  return matches.length === 1 ? matches[0] : undefined;
}

function genericTitle(filename: string) {
  return clean(filename.replace(/\.pdf$/i, "").replace(/\s*[-–—]?\s*(practice|revision|keys?)\s*$/i, "")) || "Задание из PDF";
}

function parseGenericPair(practice: PdfDocument, keys: PdfDocument, filename: string): PdfImportResult {
  const sourceBlocks = genericQuestionBlocks(practice);
  const keyBlockList = genericQuestionBlocks(keys);
  const compactAnswers = genericAnswerMap(keys);
  const sourceNumberCounts = new Map<string, number>();
  for (const block of sourceBlocks) {
    const normalizedNumber = String(Number(block.number));
    sourceNumberCounts.set(normalizedNumber, (sourceNumberCounts.get(normalizedNumber) ?? 0) + 1);
  }
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  for (const block of sourceBlocks) {
    const normalizedNumber = String(Number(block.number));
    const compactAnswer = sourceNumberCounts.get(normalizedNumber) === 1 ? compactAnswers.get(normalizedNumber) : undefined;
    const sameNumber = keyBlockList.filter(candidate => String(Number(candidate.number)) === normalizedNumber);
    const contextual = sameNumber.filter(candidate => comparableExerciseBody(candidate.prompt) === comparableExerciseBody(block.prompt));
    // A matching number is only a locator. Full question blocks must also have
    // the same prompt; otherwise an unrelated key sheet can silently grade the
    // question with a plausible-looking bold option.
    const usable = contextual;
    const possible = [
      ...(compactAnswer ? [genericCorrectOption(block, undefined, compactAnswer)] : []),
      ...usable.map(candidate => genericCorrectOption(block, candidate, undefined)),
    ].filter((option): option is GenericOption => Boolean(option));
    const unique = [...new Map(possible.map(option => [normalizeTestOption(option.text), option])).values()];
    const correct = unique.length === 1 ? unique[0] : undefined;
    questions.push({
      type: "test", prompt: block.prompt, correctAnswer: correct?.text ?? "", options: block.options.map(option => option.text), acceptedAnswers: [], points: 1,
      ...(correct ? {} : { needsReview: true, reviewReason: "В ключах не найден один однозначный правильный вариант." }),
    });
    if (!correct) skipped++;
  }
  if (!questions.length) throw new Error("Не удалось надёжно сопоставить вопросы и ответы. Проверьте, что в первом PDF есть нумерованные вопросы с вариантами, а во втором — ключи или выделенные ответы.");
  const warnings = skipped ? [`${skipped} ответов не определено: вопросы отмечены и ждут ручного ввода преподавателя.`] : [];
  return { title: genericTitle(filename), format: "УНИВЕРСАЛЬНЫЙ PDF", questions, summary: `${questions.length} вопросов распознано`, warnings };
}

function isStandaloneNumericOptionRow(value: string) {
  const directMarkers = optionMarkers(value).filter(item => /^\d+$/.test(item.marker)).map(item => Number(item.marker));
  if (directMarkers.length >= 3 && directMarkers.every((number, index) => number === index + 1)) return true;
  const body = questionStart(value)?.body ?? clean(value);
  // A numbered option-table row often looks like `2. 1) ... 2) ...`.
  // Strip the outer row number, but only classify the line as standalone when
  // the remaining text immediately starts with option 1. A normal question
  // followed by inline options must stay a real question.
  if (!/^\s*(?:\(1\)|\[1\]|1\s*(?:[):]|\s+[-–—]\s+))/u.test(body)) return false;
  const markers = optionMarkers(body).filter(item => /^\d+$/.test(item.marker)).map(item => Number(item.marker));
  return markers.length >= 3 && markers.every((number, index) => number === index + 1);
}

function layoutNumberedBlocks(document: PdfDocument) {
  const blocks: CardBlock[] = [];
  const cardMarkers = document.lines.flatMap(line => line.runs.flatMap(run => {
    const match = run.text.match(/^\s*CARD\s+(\d{1,3})\s*$/i);
    return match ? [{ page: line.page, y: line.y, x: run.x, card: Number(match[1]) }] : [];
  }));
  for (const line of document.lines) {
    if (isStandaloneNumericOptionRow(line.text)) continue;
    const runs = [...line.runs].sort((a, b) => a.x - b.x);
    const starts = runs.map((run, index) => {
      const match = questionStart(run.text);
      if (match) return { index, match };
      // In multi-column worksheets pdf.js commonly emits `1.` and the body as
      // separate text runs. Treat the standalone marker as the column start.
      const standalone = run.text.match(/^\s*(\d{1,3})\s*[.):]\s*$/u);
      const number = standalone ? Number(standalone[1]) : 0;
      return { index, match: number >= 1 && number <= 999 ? { number, body: "" } : undefined };
    }).filter((item): item is { index: number; match: QuestionStart } => Boolean(item.match));
    if (starts.length < 2) continue;
    const above = cardMarkers.filter(marker => marker.page === line.page && marker.y > line.y);
    const nearestY = above.length ? Math.min(...above.map(marker => marker.y - line.y)) : Number.POSITIVE_INFINITY;
    const rowMarkers = above.filter(marker => Math.abs((marker.y - line.y) - nearestY) < 2.2).sort((left, right) => left.x - right.x);
    starts.forEach((start, position) => {
      const marker = [...rowMarkers].sort((left, right) => Math.abs(left.x - runs[start.index].x) - Math.abs(right.x - runs[start.index].x))[0];
      const markerIndex = marker ? rowMarkers.indexOf(marker) : -1;
      const nextMarker = markerIndex >= 0 ? rowMarkers[markerIndex + 1] : undefined;
      // Content can occupy almost the full column, so cut immediately before
      // the next column marker (not at the midpoint between column starts).
      const rightBoundary = nextMarker ? nextMarker.x - 3 : Number.POSITIVE_INFINITY;
      const boundaryIndex = runs.findIndex((run, index) => index > start.index && run.x >= rightBoundary);
      const segmentEnd = Math.min(starts[position + 1]?.index ?? runs.length, boundaryIndex >= 0 ? boundaryIndex : runs.length);
      const segment = runs.slice(start.index, segmentEnd);
      const text = clean(segment.map(run => run.text).join(" "));
      const boldText = clean(segment.filter(run => run.bold).map(run => run.text).join(" "));
      blocks.push({
        card: marker?.card ?? line.page,
        cardReliable: Boolean(marker),
        number: start.match.number,
        order: blocks.length,
        text,
        boldText,
        lines: [{ ...line, text, boldText, runs: segment }],
      });
    });
  }
  return blocks;
}

function inlineNumberedBlocks(document: PdfDocument) {
  const blocks: CardBlock[] = [];
  const hasUseOfEnglishRows = document.lines.some(line => Boolean(parsePotentialUseOfEnglishOptionRow(line)));
  for (const line of document.lines) {
    if (hasUseOfEnglishRows && /(?:^|\s)[1-8]\s*\.\s*(?:…|\.(?:\s*\.){2,})/.test(line.text)) continue;
    const matches = [...line.text.matchAll(/(?:^|\s)(?:№\s*)?(\d{1,3})\s*[.):]\s+/gu)];
    if (matches.length < 2) continue;
    matches.forEach((match, index) => {
      const start = (match.index ?? 0) + (match[0].length - match[0].trimStart().length);
      const end = matches[index + 1]?.index ?? line.text.length;
      const text = clean(line.text.slice(start, end));
      blocks.push({ card: line.page, cardReliable: false, number: Number(match[1]), order: blocks.length, text, boldText: "", lines: [{ ...line, text, boldText: "" }] });
    });
  }
  return blocks;
}

function universalNumberedBlocks(document: PdfDocument) {
  const ordinary = cardNumberedBlocks(document).filter(block => !isStandaloneNumericOptionRow(block.lines[0]?.text ?? block.text));
  const layout = layoutNumberedBlocks(document);
  const inline = inlineNumberedBlocks(document);
  // A document may mix ordinary single-column pages with multi-column rows.
  // Layout blocks replace only the ordinary block that starts on that same
  // physical row; blocks from every other row remain in the ensemble.
  const layoutRows = new Set(layout.map(block => {
    const first = block.lines[0];
    return `${first?.page ?? 0}:${Math.round((first?.y ?? 0) * 10)}`;
  }));
  const ordinaryOutsideLayoutRows = ordinary.filter(block => {
    const first = block.lines[0];
    return !layoutRows.has(`${first?.page ?? 0}:${Math.round((first?.y ?? 0) * 10)}`);
  });
  const combined = [...ordinaryOutsideLayoutRows, ...layout, ...inline];
  return [...new Map(combined.map(block => [`${block.lines[0]?.page}:${comparable(block.text)}`, block])).values()]
    .sort((left, right) => (left.lines[0]?.page ?? 0) - (right.lines[0]?.page ?? 0) || (right.lines[0]?.y ?? 0) - (left.lines[0]?.y ?? 0))
    .map((block, order) => ({ ...block, order }));
}

function interleavedNumericChoiceQuestions(practice: PdfDocument, keys: PdfDocument) {
  type ChoiceRow = { number: number; prompt: string; options: GenericOption[]; optionLine: PdfLine };
  const collect = (document: PdfDocument) => {
    const rows: ChoiceRow[] = [];
    for (let index = 0; index + 1 < document.lines.length; index++) {
      const prompt = questionStart(document.lines[index].text);
      if (!prompt || isStandaloneNumericOptionRow(document.lines[index].text)) continue;
      const optionLine = document.lines[index + 1];
      if (!isStandaloneNumericOptionRow(optionLine.text)) continue;
      const parsed = universalOptions(optionLine.text);
      if (parsed.options.length < 3) continue;
      rows.push({ number: prompt.number, prompt: prompt.body, options: parsed.options, optionLine });
    }
    return rows;
  };
  const source = collect(practice);
  const answers = collect(keys);
  if (!source.length || source.length !== answers.length) return { questions: [] as ImportedQuestion[], candidates: source.length, skipped: source.length };
  let skipped = 0;
  const questions = source.flatMap((row, index) => {
    const key = answers[index];
    if (row.number !== key.number || comparableExerciseBody(row.prompt) !== comparableExerciseBody(key.prompt)) {
      skipped++;
      return [reviewQuestion({ type: "test", prompt: row.prompt.replace(/_{3,}|…|\.{3,}/g, "[____]"), options: row.options.map(option => option.text), acceptedAnswers: [], points: 1 }, "Строка вариантов не сопоставилась с соответствующей строкой ключей.")];
    }
    const directMarker = key.optionLine.boldText.match(/(?:^|\s)([1-9])\s*[).:]\s*/)?.[1];
    const direct = directMarker ? row.options[Number(directMarker) - 1] : undefined;
    const marked = direct ? [direct] : row.options.filter(option => boldContainsChoice(key.optionLine.boldText, option.text));
    if (marked.length !== 1) {
      skipped++;
      return [reviewQuestion({ type: "test", prompt: row.prompt.replace(/_{3,}|…|\.{3,}/g, "[____]"), options: row.options.map(option => option.text), acceptedAnswers: [], points: 1 }, "Правильный вариант в строке ключей не выделен однозначно.")];
    }
    return [{
      type: "test" as const,
      prompt: row.prompt.replace(/_{3,}|…|\.{3,}/g, "[____]"),
      correctAnswer: marked[0].text,
      options: row.options.map(option => option.text),
      acceptedAnswers: [], points: 1,
    }];
  });
  return { questions, candidates: source.length, skipped };
}

type StructuralUseOfEnglishPassage = { number: number; lines: string[]; rows: UseOfEnglishRow[] };

function collectStructuralUseOfEnglishPassages(document: PdfDocument) {
  // A passage starts with its first inner blank (`1. …`). Continuation lines
  // may themselves begin with `2.`/`3.` and contain later blanks; treating
  // those as new passages truncates the original text and misnumbers it.
  const firstNumberedBlank = /(?:^|\s)1\s*\.\s*(?:…|\.(?:\s*\.){2,})/;
  const passages: StructuralUseOfEnglishPassage[] = [];
  let current: StructuralUseOfEnglishPassage | null = null;
  for (const line of document.lines) {
    if (/^©?kate\.n\.eng/i.test(line.text)) continue;
    const row = parsePotentialUseOfEnglishOptionRow(line);
    if (row && current) { current.rows.push(row); continue; }
    if (/^\s*[1-8]\s+(?![.…])/.test(line.text) && line.runs.length >= 4) continue;
    const start = questionStart(line.text);
    if (start && firstNumberedBlank.test(start.body)) {
      if (current) passages.push(current);
      current = { number: start.number, lines: [start.body], rows: [] };
      continue;
    }
    if (current && !/^(?:[A-ZА-Я0-9 -]+(?:PRACTICE|KEYS)|CARD\b)/.test(line.text)) current.lines.push(line.text);
  }
  if (current) passages.push(current);
  return passages;
}

function genericUseOfEnglishQuestions(practice: PdfDocument, keys: PdfDocument) {
  const source = collectStructuralUseOfEnglishPassages(practice);
  const answers = collectStructuralUseOfEnglishPassages(keys);
  if (!source.length) return { questions: [] as ImportedQuestion[], candidates: 0, skipped: 0 };
  const questions: ImportedQuestion[] = [];
  let candidates = 0;
  let skipped = 0;
  source.forEach(passage => {
    const sourceText = clean(passage.lines.join(" "));
    const matchingAnswers = answers.filter(answer => answer.number === passage.number
      && comparableExerciseBody(sourceText) === comparableExerciseBody(clean(answer.lines.join(" "))));
    const answer = matchingAnswers.length === 1 ? matchingAnswers[0] : undefined;
    const rows = passage.rows.length ? passage.rows : answer?.rows ?? [];
    candidates += rows.length;
    for (const row of rows) {
      const marker = new RegExp(`(?:^|\\s)${row.number}\\s*\\.\\s*(?:…|\\.(?:\\s*\\.){2,})`);
      const answerRows = answer?.rows.filter(candidate => candidate.number === row.number) ?? [];
      const answersForRow = [...new Map(answerRows.filter(candidate => candidate.correctAnswer).map(candidate => [normalizeTestOption(candidate.correctAnswer), candidate.correctAnswer])).values()];
      const options = row.options.length >= 2 ? row.options : answerRows[0]?.options ?? [];
      if (options.length < 2) { skipped++; continue; }
      const base = { type: "test" as const, prompt: `Текст ${passage.number}, пропуск ${row.number}.\n${markUseOfEnglishBlank(sourceText, row.number)}`, options, acceptedAnswers: [], points: 1 };
      if (!marker.test(sourceText)) {
        questions.push(reviewQuestion(base, "Не удалось надёжно связать строку вариантов с пропуском в тексте."));
        skipped++;
        continue;
      }
      if (answersForRow.length === 1 && options.some(option => normalizeTestOption(option) === normalizeTestOption(answersForRow[0]))) {
        questions.push({ ...base, correctAnswer: answersForRow[0] });
      } else {
        questions.push(reviewQuestion(base, "Для пропуска в таблице не найден один выделенный вариант."));
        skipped++;
      }
    }
  });
  return { questions, candidates, skipped };
}

function universalOptions(body: string) {
  return parseInlineOptions(body);
}

function reviewQuestion(question: Omit<ImportedQuestion, "correctAnswer" | "needsReview" | "reviewReason">, reason: string): ImportedQuestion {
  return { ...question, correctAnswer: "", needsReview: true, reviewReason: reason };
}

function universalSlashTemplate(source: CardBlock) {
  if (!source.text.includes("/")) return undefined;
  const body = removeLeadingNumber(source.text);
  // A long matching/fill-in table may contain an incidental `poor/rich`
  // example. It is not one slash-choice question and must not become a giant
  // review card with that pair as its only options.
  const explicitFillBlanks = body.match(/_{3,}/g) ?? [];
  if (body.length > 500 || explicitFillBlanks.length > 1) return undefined;
  const parts = body.split(/\s*\/\s*/);
  if (parts.length >= 2 && parts.length <= 8) {
    const first = parts[0] ?? "";
    const last = parts.at(-1) ?? "";
    const firstOption = first.match(/([\p{L}][\p{L}'’-]*)\s*$/u);
    const lastOption = last.match(/^\s*([\p{L}][\p{L}'’-]*)/u);
    if (firstOption && lastOption) {
      const options = [firstOption[1], ...parts.slice(1, -1).map(clean), lastOption[1]];
      const normalized = options.map(normalizeTestOption);
      if (options.every(option => option && !/\s/.test(option)) && new Set(normalized).size === options.length) {
        const prefix = first.slice(0, firstOption.index);
        const suffix = last.slice((lastOption.index ?? 0) + lastOption[0].length);
        return { prompt: clean(`${prefix}[____]${suffix}`), options };
      }
    }
  }
  const pattern = /([\p{L}\p{N}][\p{L}\p{N}'’ -]{0,35}?)\s*\/\s*([\p{L}\p{N}][\p{L}\p{N}'’ -]{0,35}?)(?=[,.;!?)]|\s+(?:to|in|on|at|for|with|from|of|the|a|an|is|are|was|were|has|have|had|will|would|can|could|should|may|might|must)\b|$)/giu;
  const matches = [...body.matchAll(pattern)];
  if (matches.length !== 1) return undefined;
  const options = [clean(matches[0][1]), clean(matches[0][2])];
  const start = matches[0].index ?? 0;
  const prompt = clean(`${body.slice(0, start)}[____]${body.slice(start + matches[0][0].length)}`);
  return { prompt, options };
}

function reliableBoldAnswer(block: CardBlock | undefined) {
  if (!block) return "";
  const body = comparableExerciseBody(removeLeadingNumber(trimTrailingExerciseMetadata(block.text)));
  const candidates = block.lines.flatMap(line => {
    const value = clean(line.boldText
      .replace(/^\s*\d{1,3}\s*[.):]?\s*/, "")
      .replace(/\s+(?:TEXT|CARD)\s+\d{1,3}\b.*$/i, "")
      .replace(/\s+©.*$/i, "")
      .replace(/^[\p{P}\p{S}\s]+/u, ""));
    return value ? [value] : [];
  }).filter(value => value.length <= 100
    && comparableExerciseBody(value) !== body
    && comparableExerciseBody(value).length < body.length * 0.8
    && !/^(?:KEYS?|PRACTICE|REVISION|ARTICLES?|PREPOSITIONS?|COLLOCATIONS?)$/i.test(value)
    && !/^(?:TEXT|CARD)\s+\d{1,3}$/i.test(value)
    && !/^[ABАВ]\s*\d{1,2}\s*-\s*[ABАВ]?\s*\d{1,2}\b/i.test(value)
    && !/^(?:in|out)\s+of\s+class\s+practice$/i.test(value)
    && !/^(?:choose|complete|match|paraphrase|add|insert|read|find|fill)\b/i.test(value));
  const unique = [...new Map(candidates.map(value => [comparable(value), value])).values()];
  return unique.length === 1 ? unique[0] : "";
}

function comparableExerciseBody(value: string) {
  return comparable(value
    .replace(/\s+(?:TEXT|CARD)\s+\d{1,3}\b.*$/i, "")
    .replace(/\s+©.*$/i, ""));
}

function trimTrailingExerciseMetadata(value: string) {
  return clean(value
    .replace(/\s+©.*$/i, "")
    .replace(/\s+(?:TEXT|CARD)\s+\d{1,3}\b.*$/i, "")
    .replace(/\s+[ABАВ]\s*\d{1,2}\s*-\s*[ABАВ]?\s*\d{1,2}\s*[.:].*$/i, ""));
}

function compactDottedAnswer(sourceText: string, keyText: string) {
  const blankCount = (sourceText.match(dottedBlankPattern) ?? []).length;
  if (blankCount !== 1) return "";
  const [before = "", after = ""] = sourceText.split(dottedBlankPattern);
  const beforeTokens = wordTokens(removeLeadingNumber(before)).map(token => token.value);
  const afterTokens = wordTokens(after).map(token => token.value);
  const compactKey = keyText.match(/^\s*\d{1,3}\.\s*(.*?)(?=\s+\d{1,3}\.\s|$)/)?.[1] ?? removeLeadingNumber(keyText);
  const keyTokens = wordTokens(compactKey).map(token => token.value);
  if (!beforeTokens.length || keyTokens.length < 2 || keyTokens.length > 40) return "";
  const folded = (value: string) => comparable(value);
  const sourceContext = [...beforeTokens, ...afterTokens].map(folded);
  const containsSequence = (container: string[], sequence: string[]) => sequence.length > 0
    && container.some((_, index) => index + sequence.length <= container.length
      && sequence.every((token, offset) => token === container[index + offset]));
  const minimumBeforeAnchor = afterTokens.length < 2 && beforeTokens.length >= 3 ? 3 : Math.min(2, beforeTokens.length);
  for (let anchorLength = Math.min(3, beforeTokens.length); anchorLength >= minimumBeforeAnchor; anchorLength--) {
    const anchor = beforeTokens.slice(-anchorLength).map(folded);
    for (let start = 0; start + anchor.length < keyTokens.length; start++) {
      if (!anchor.every((token, index) => token === folded(keyTokens[start + index]))) continue;
      const answerStart = start + anchor.length;
      for (let answerLength = 1; answerLength <= 3 && answerStart + answerLength <= keyTokens.length; answerLength++) {
        const afterStart = answerStart + answerLength;
        const afterAnchorLength = Math.min(4, afterTokens.length, keyTokens.length - afterStart);
        const minimumAfterAnchor = Math.min(2, afterTokens.length);
        const afterMatches = afterAnchorLength === 0
          || (afterStart + afterAnchorLength <= keyTokens.length
            && afterTokens.slice(0, afterAnchorLength).every((token, index) => folded(token) === folded(keyTokens[afterStart + index])));
        // Require evidence on both sides whenever the source has text after
        // the blank. A single shared word before the blank is not enough.
        const contextStrength = anchorLength + afterAnchorLength;
        if (!afterMatches || afterAnchorLength < minimumAfterAnchor || contextStrength < 4) continue;
        const keyContext = [...keyTokens.slice(0, answerStart), ...keyTokens.slice(afterStart)].map(folded);
        const nearFullContext = keyContext.length >= Math.ceil(sourceContext.length * 0.8);
        if (nearFullContext && !containsSequence(keyContext, sourceContext) && !containsSequence(sourceContext, keyContext)) continue;
        return clean(keyTokens.slice(answerStart, afterStart).join(" "));
      }
    }
  }
  return "";
}

function structuralQuestions(practice: PdfDocument, keys: PdfDocument) {
  const questions: ImportedQuestion[] = [];
  const sourceBlocks = universalNumberedBlocks(practice);
  const allAnswers = universalNumberedBlocks(keys);
  const useOfEnglishBodies = collectStructuralUseOfEnglishPassages(practice)
    .filter(passage => passage.rows.length > 0)
    .map(passage => comparableExerciseBody(clean(passage.lines.join(" "))))
    .filter(Boolean);
  const answerCandidates = (source: CardBlock) => {
    const sameNumber = allAnswers.filter(block => block.number === source.number);
    // Explicit CARD headings are a reliable identity even when the physical
    // order of cards differs between PDFs. Without such headings, keep every
    // same-number block and require a unique contextual match.
    const sameCard = source.cardReliable
      ? sameNumber.filter(block => block.cardReliable && block.card === source.card)
      : [];
    const candidates = sameCard.length ? sameCard : sameNumber;
    return [...new Map(candidates.map(block => [`${block.lines[0]?.page}:${block.order}:${comparable(block.text)}`, block])).values()];
  };
  let candidates = 0;
  let skipped = 0;
  let omitted = 0;
  for (const source of sourceBlocks) {
    const sourceText = trimTrailingExerciseMetadata(source.text);
    const body = removeLeadingNumber(sourceText);
    const bodyKey = comparableExerciseBody(body);
    if (bodyKey.length >= 12 && useOfEnglishBodies.some(passage => passage.includes(bodyKey))) continue;
    const embeddedNumberedBlanks = body.match(/(?:^|\s)[1-8]\s*\.\s*(?:…|\.(?:\s*\.){2,})/g) ?? [];
    if (embeddedNumberedBlanks.length && practice.lines.some(line => Boolean(parsePotentialUseOfEnglishOptionRow(line)))) continue;
    const parsed = universalOptions(body);
    if (parsed.options.length >= 2) {
      candidates++;
      const genericBlock: GenericQuestionBlock = { number: String(source.number), body, boldText: source.boldText, options: parsed.options, prompt: parsed.prompt };
      const optionFor = (candidate: CardBlock) => {
        const candidateBody = removeLeadingNumber(trimTrailingExerciseMetadata(candidate.text));
        const candidateParsed = universalOptions(candidateBody);
        const contextual = candidateParsed.options.length >= 2
          && comparableExerciseBody(candidateParsed.prompt) === comparableExerciseBody(parsed.prompt);
        if (!contextual) return undefined;
        const keyBlock: GenericQuestionBlock = { number: String(candidate.number), body: candidateBody, boldText: candidate.boldText, options: candidateParsed.options, prompt: candidateParsed.prompt };
        const directMarker = candidateBody.match(/^\s*([A-HА-З]|\d{1,2})\s*[).:]\s*/i)?.[1];
        return genericCorrectOption(genericBlock, keyBlock, directMarker);
      };
      const possible = answerCandidates(source).flatMap(candidate => {
        const option = optionFor(candidate);
        return option ? [option] : [];
      });
      const unique = [...new Map(possible.map(option => [normalizeTestOption(option.text), option])).values()];
      const correct = unique.length === 1 ? unique[0] : undefined;
      const base = { type: "test" as const, prompt: parsed.prompt || body, options: parsed.options.map(option => option.text), acceptedAnswers: [], points: 1 };
      questions.push(correct ? { ...base, correctAnswer: correct.text } : reviewQuestion(base, "В ключах найдено несколько вариантов ответа или правильный вариант не выделен."));
      if (!correct) skipped++;
      continue;
    }

    const structuralBlankCount = (sourceText.match(dottedBlankPattern) ?? []).length;
    // If the line already contains explicit blanks, slashes usually belong to
    // fixed phrases (`people/sb`, `job/position`) rather than answer choices.
    const slash = structuralBlankCount ? undefined : universalSlashTemplate(source);
    if (slash) {
      candidates++;
      const marked = answerCandidates(source).flatMap(candidate => {
        const candidateTemplate = universalSlashTemplate(candidate);
        const contextual = candidateTemplate
          && comparableExerciseBody(candidateTemplate.prompt) === comparableExerciseBody(slash.prompt);
        if (!contextual) return [];
        const options = slash.options.filter(option => boldContainsChoice(candidate.boldText, option));
        return options.length === 1 ? options : [];
      });
      const unique = [...new Map(marked.map(answer => [normalizeTestOption(answer), answer])).values()];
      const base = { type: "test" as const, prompt: slash.prompt, options: slash.options, acceptedAnswers: [], points: 1 };
      questions.push(unique.length === 1 ? { ...base, correctAnswer: unique[0] } : reviewQuestion(base, "Правильный вариант среди разделённых знаком / слов не определён однозначно."));
      if (unique.length !== 1) skipped++;
      continue;
    }

    const blankCount = structuralBlankCount;
    if (blankCount) {
      candidates += blankCount;
      const sourceAnswerCandidates = answerCandidates(source);
      const possible = sourceAnswerCandidates.flatMap(candidate => {
        const candidateText = trimTrailingExerciseMetadata(candidate.text);
        let found = matchDottedAnswers(sourceText, candidateText);
        if (found.length !== blankCount) {
          const withoutHints = sourceText.replace(/\s*\([A-ZА-Я][A-ZА-Я -]{1,30}\)/gu, "");
          found = matchDottedAnswers(withoutHints, candidateText);
        }
        if (found.length !== blankCount && blankCount > 1) {
          const marked = reliableBoldAnswer(candidate);
          if (marked) {
            const escaped = marked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const candidateWithoutTrailingKey = clean(candidateText.replace(new RegExp(`\\s*${escaped}\\s*$`, "iu"), ""));
            const sameExercise = comparableExerciseBody(removeLeadingNumber(candidateWithoutTrailingKey))
              === comparableExerciseBody(removeLeadingNumber(sourceText));
            if (sameExercise) found = Array.from({ length: blankCount }, () => marked);
          }
        }
        if (found.length === blankCount && found.every(Boolean)) return [found];
        if (blankCount === 1) {
          const compact = compactDottedAnswer(sourceText, candidateText);
          if (compact) return [[compact]];
        }
        return [];
      });
      const uniqueMatches = [...new Map(possible.map(found => [found.map(comparable).join("|"), found])).values()];
      const matches = uniqueMatches.length === 1 ? uniqueMatches[0] : [];
      if (matches.length !== blankCount || matches.some(value => !value)) {
        // A short numbered sentence is still a real exercise. Length is only a
        // guard against accidental page-sized blocks; it must not make a clear
        // unanswered question disappear from the teacher's preview.
        const reviewable = bodyKey.length >= 4 && body.length <= 1200 && blankCount <= 8;
        if (reviewable) {
          for (let index = 0; index < blankCount; index++) {
            const prompt = `${/\([A-ZА-Я]{2,}\)/u.test(body) ? "Образуйте нужную форму слова в скобках." : "Заполните пропуск."}\n${markDottedBlank(body, index)}`;
            questions.push(reviewQuestion({ type: "text", prompt, options: [], acceptedAnswers: [], points: 1 }, "Ответ для этого пропуска отсутствует или неоднозначен."));
          }
          skipped += blankCount;
        } else {
          omitted += blankCount;
        }
        continue;
      }
      const distinct = [...new Map(matches.map(value => [comparable(value), value])).values()];
      if (blankCount > 1 && distinct.length === 1) {
        questions.push({
          type: "text", prompt: `Введите одно общее слово во все пропуски.\n${body.replace(dottedBlankPattern, "[____]")}`,
          correctAnswer: distinct[0], options: [], acceptedAnswers: [], points: 1,
        });
        continue;
      }
      matches.forEach((rawAnswer, index) => {
        const alternatives = answerAlternatives(rawAnswer);
        const correctAnswer = alternatives[0];
        if (!correctAnswer) { skipped++; return; }
        const acceptedAnswers = alternatives.slice(1);
        if (/^X$/i.test(correctAnswer)) acceptedAnswers.push("-", "—", "без предлога", "без артикля", "ничего");
        questions.push({
          type: "text", prompt: `${/\([A-ZА-Я]{2,}\)/u.test(body) ? "Образуйте нужную форму слова в скобках." : "Заполните пропуск."}\n${markDottedBlank(body, index)}`,
          correctAnswer, options: [], acceptedAnswers, points: 1,
        });
      });
      continue;
    }

    const markerCount = (sourceText.match(/\([1-5]\)/g) ?? []).length;
    if (markerCount >= 3) {
      candidates++;
      const possible = answerCandidates(source).flatMap(candidate => {
        const candidateBody = removeLeadingNumber(trimTrailingExerciseMetadata(candidate.text));
        const contextual = comparableExerciseBody(candidateBody) === comparableExerciseBody(body);
        if (!contextual) return [];
        const candidateMarkers = markedFragmentNumbers(candidate);
        return candidateMarkers?.size === 1 ? [...candidateMarkers] : [];
      });
      const markers = [...new Set(possible)];
      if (markers.length === 1) {
        questions.push({ type: "test", prompt: `Найдите ошибочный фрагмент.\n${body}`, correctAnswer: markers[0], options: ["1", "2", "3", "4", "5"], acceptedAnswers: [], points: 1 });
      } else {
        questions.push(reviewQuestion({ type: "test", prompt: `Найдите ошибочный фрагмент.\n${body}`, options: ["1", "2", "3", "4", "5"], acceptedAnswers: [], points: 1 }, "Номер ошибочного фрагмента не выделен однозначно."));
        skipped++;
      }
      continue;
    }

    const markedFor = (candidate: CardBlock) => {
      const candidateBody = removeLeadingNumber(trimTrailingExerciseMetadata(candidate.text));
      const marked = reliableBoldAnswer(candidate);
      return marked && comparableExerciseBody(candidateBody) === comparableExerciseBody(body) ? marked : "";
    };
    const markedAnswers = [...new Map(answerCandidates(source)
      .map(markedFor).filter(Boolean).map(marked => [comparable(marked), marked])).values()];
    if (markedAnswers.length === 1) {
      candidates++;
      questions.push({ type: "text", prompt: `Введите выделенное в ключе слово или выражение.\n${body}`, correctAnswer: markedAnswers[0], options: [], acceptedAnswers: [], points: 1 });
    }
  }
  return { questions, candidates, skipped, omitted };
}

function stripPdfDecoration(value: string) {
  return clean(value.replace(/^\s*[o●○]\s*/u, ""));
}

function appendedLineQuestions(practice: PdfDocument, keys: PdfDocument) {
  const questions: ImportedQuestion[] = [];
  const used = new Set<string>();
  for (const sourceLine of practice.lines) {
    const source = stripPdfDecoration(sourceLine.text);
    const hasCompletePromptEnding = /[?!.…:;][)'"’”»\]]*$/u.test(source);
    const hasDottedBlank = (source.match(dottedBlankPattern) ?? []).length > 0;
    if (source.length < 12 || hasDottedBlank || !hasCompletePromptEnding || /^(?:©|CARD\b|A\d+\b|B\d+\b|\*|Choose\b)/i.test(source) || (source === source.toUpperCase() && !/[?.!]$/.test(source))) continue;
    const sourceFolded = plain(source).toLocaleLowerCase("en-US");
    const matches = keys.lines.filter(line => line.page === sourceLine.page).flatMap(line => {
      const key = stripPdfDecoration(line.text);
      const keyFolded = plain(key).toLocaleLowerCase("en-US");
      if (!keyFolded.startsWith(sourceFolded) || keyFolded === sourceFolded) return [];
      const rawSuffix = key.slice(source.length);
      if (!/^\s+/u.test(rawSuffix)) return [];
      const suffix = clean(rawSuffix.replace(/^\s*[o●○]\s*/u, ""));
      if (!suffix || suffix.length > 120 || /^(?:[-–—]?\s*KEYS?|PRACTICE)$/i.test(suffix) || /^[\p{P}\p{S}\d\s]+$/u.test(suffix)) return [];
      return [{ suffix, line }];
    });
    const distinct = [...new Map(matches.map(item => [comparable(item.suffix), item.suffix])).values()];
    if (distinct.length !== 1) continue;
    const alternatives = answerAlternatives(distinct[0]);
    if (!alternatives.length) continue;
    const identity = `${comparable(source)}:${comparable(alternatives[0])}`;
    if (used.has(identity)) continue;
    used.add(identity);
    questions.push({ type: "text", prompt: source, correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1 });
  }
  return questions;
}

type QuestionStrategy = { name: string; label: string; questions: ImportedQuestion[] };

function questionIdentity(question: ImportedQuestion) {
  const content = question.prompt.split("\n").at(-1) ?? question.prompt;
  const marked = content
    .replace(/\[____\]/g, " TARGETBLANK ")
    .replace(dottedBlankPattern, " OTHERBLANK ");
  return comparable(marked);
}

function resolveQuestionStrategies(strategies: QuestionStrategy[]) {
  const questions: ImportedQuestion[] = [];
  const owners: Array<string | null> = [];
  const firstByIdentity = new Map<string, number>();
  const contributed = new Set<string>();
  let conflicts = 0;

  for (const strategy of strategies) {
    for (const question of strategy.questions) {
      const identity = questionIdentity(question);
      if (!identity) continue;
      const previousIndex = firstByIdentity.get(identity);
      if (previousIndex === undefined) {
        firstByIdentity.set(identity, questions.length);
        questions.push(question);
        owners.push(strategy.name);
        contributed.add(strategy.name);
        continue;
      }
      if (owners[previousIndex] === strategy.name) {
        questions.push(question);
        owners.push(strategy.name);
        contributed.add(strategy.name);
        continue;
      }
      const previous = questions[previousIndex];
      if (owners[previousIndex] === "conflict") continue;
      const previousAnswer = normalizeTestOption(previous.correctAnswer);
      const nextAnswer = normalizeTestOption(question.correctAnswer);
      if (!previousAnswer && nextAnswer) {
        questions[previousIndex] = question;
        owners[previousIndex] = strategy.name;
        contributed.add(strategy.name);
        continue;
      }
      if (previousAnswer && !nextAnswer) continue;
      if (previousAnswer === nextAnswer) continue;
      questions[previousIndex] = reviewQuestion({
        type: previous.type,
        prompt: previous.prompt,
        options: previous.options,
        acceptedAnswers: [],
        points: previous.points,
      }, "Разные способы распознавания нашли конфликтующие ответы. Выберите правильный ответ вручную.");
      owners[previousIndex] = "conflict";
      conflicts++;
    }
  }
  return { questions, contributed, conflicts };
}

type WordToken = { value: string; normalized: string; index: number };

function wordTokens(value: string): WordToken[] {
  return [...value.matchAll(/[\p{L}][\p{L}’'`-]*/gu)].map(match => ({
    value: match[0], normalized: comparable(match[0]), index: match.index ?? 0,
  }));
}

function spellingDifferenceQuestions(practice: PdfDocument, keys: PdfDocument) {
  const source = wordTokens(practice.text);
  const target = wordTokens(keys.text);
  if (source.length < 20 || target.length < 20 || source.length * target.length > 2_000_000) return [];
  const width = target.length + 1;
  const costs = new Uint16Array((source.length + 1) * width);
  for (let i = 0; i <= source.length; i++) costs[i * width] = i;
  for (let j = 0; j <= target.length; j++) costs[j] = j;
  for (let i = 1; i <= source.length; i++) {
    for (let j = 1; j <= target.length; j++) {
      const substitution = costs[(i - 1) * width + j - 1] + (source[i - 1].normalized === target[j - 1].normalized ? 0 : 1);
      const deletion = costs[(i - 1) * width + j] + 1;
      const insertion = costs[i * width + j - 1] + 1;
      costs[i * width + j] = Math.min(substitution, deletion, insertion);
    }
  }
  const distance = costs[source.length * width + target.length];
  if (distance / Math.max(source.length, target.length) > 0.18) return [];

  const substitutions: Array<{ source: WordToken; target: WordToken; sourcePosition: number }> = [];
  let i = source.length;
  let j = target.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const penalty = source[i - 1].normalized === target[j - 1].normalized ? 0 : 1;
      if (costs[i * width + j] === costs[(i - 1) * width + j - 1] + penalty) {
        if (penalty) substitutions.push({ source: source[i - 1], target: target[j - 1], sourcePosition: i - 1 });
        i--; j--; continue;
      }
    }
    if (i > 0 && costs[i * width + j] === costs[(i - 1) * width + j] + 1) { i--; continue; }
    j--;
  }
  substitutions.reverse();
  return substitutions.filter(item => item.source.value.length > 1 && item.target.value.length > 1).map(item => {
    const start = source[Math.max(0, item.sourcePosition - 7)]?.index ?? 0;
    const endToken = source[Math.min(source.length - 1, item.sourcePosition + 7)];
    const end = (endToken?.index ?? practice.text.length) + (endToken?.value.length ?? 0);
    const context = clean(practice.text.slice(start, end));
    return {
      type: "text" as const,
      prompt: `Исправьте слово «${item.source.value}».\n…${context}…`,
      correctAnswer: item.target.value, options: [], acceptedAnswers: [], points: 1,
    };
  });
}

function parseUniversalPair(practice: PdfDocument, keys: PdfDocument, filename: string): PdfImportResult {
  let generic: ImportedQuestion[] = [];
  let genericWarnings: string[] = [];
  try {
    const result = parseGenericPair(practice, keys, filename);
    generic = result.questions;
    genericWarnings = result.warnings ?? [];
  } catch { /* Other structural strategies may still recognize the pair. */ }
  const useOfEnglish = genericUseOfEnglishQuestions(practice, keys);
  const interleaved = interleavedNumericChoiceQuestions(practice, keys);
  const structural = structuralQuestions(practice, keys);
  const useOfEnglishTexts = useOfEnglish.questions.map(question => comparable(
    (question.prompt.split("\n").at(-1) ?? question.prompt).replace(/\[____\]|…|\.{3,}/g, " "),
  ));
  const structuralQuestionsWithoutPassageFragments = structural.questions.filter(question => {
    if (!question.needsReview || !useOfEnglishTexts.length) return true;
    const rawContent = (question.prompt.split("\n").at(-1) ?? question.prompt).replace(/\[____\]|…|\.{3,}/g, " ");
    const content = comparable(rawContent);
    if (content.length < 6) return true;
    const tokens = wordTokens(rawContent).map(token => token.normalized).filter(Boolean);
    const anchors = tokens.length >= 4
      ? tokens.slice(0, -3).map((_, index) => tokens.slice(index, index + 4).join(""))
      : [content];
    return !useOfEnglishTexts.some(text => anchors.some(anchor => anchor.length >= 6 && text.includes(anchor)));
  });
  const tabular = appendedLineQuestions(practice, keys);
  const structuralStrategies: QuestionStrategy[] = [
    { name: "use-of-english", label: "тексты с таблицами вариантов", questions: useOfEnglish.questions },
    { name: "interleaved", label: "числовые варианты", questions: interleaved.questions },
    { name: "structural", label: "структурные задания", questions: structuralQuestionsWithoutPassageFragments },
    { name: "generic", label: "варианты ответа", questions: generic },
    { name: "tabular", label: "табличные строки", questions: tabular },
  ];
  let resolved = resolveQuestionStrategies(structuralStrategies);
  const spelling = resolved.questions.length ? [] : spellingDifferenceQuestions(practice, keys);
  if (spelling.length) resolved = resolveQuestionStrategies([{ name: "spelling", label: "исправления", questions: spelling }]);
  const questions = resolved.questions;
  if (!questions.length) throw new Error("Не удалось надёжно сопоставить задания и ключи. Убедитесь, что PDF содержит текстовый слой, а в ключах ответы выделены, вписаны в пропуски или добавлены справа от заданий.");
  const warnings: string[] = [];
  if (resolved.contributed.has("generic")) warnings.push(...genericWarnings);
  if (structural.omitted) warnings.push(`${structural.omitted} фрагментов не добавлены: границы вопроса не удалось определить надёжно.`);
  const modes = (spelling.length ? [{ name: "spelling", label: "исправления" }] : structuralStrategies)
    .filter(strategy => resolved.contributed.has(strategy.name)).map(strategy => strategy.label);
  const needsReview = questions.filter(question => question.needsReview || !question.correctAnswer).length;
  if (needsReview) warnings.unshift(`${needsReview} ответов пропущены или неоднозначны: они выделены жёлтым и должны быть заполнены либо исключены преподавателем вручную.`);
  return {
    title: genericTitle(filename), format: "УНИВЕРСАЛЬНЫЙ PDF", questions,
    summary: `${questions.length} вопросов распознано (${modes.join(", ")})${needsReview ? `; ${needsReview} требуют ответа преподавателя` : ""}`, warnings,
  };
}

function sanitizeResult(result: PdfImportResult): PdfImportResult {
  let removedDuplicates = 0;
  const questions = result.questions.map(question => {
    if (question.type !== "test") return question;
    const seen = new Set<string>();
    const options = question.options.filter(option => {
      const key = normalizeTestOption(option);
      if (!key || seen.has(key)) { removedDuplicates++; return false; }
      seen.add(key); return true;
    });
    const correctAnswer = options.find(option => normalizeTestOption(option) === normalizeTestOption(question.correctAnswer)) ?? question.correctAnswer;
    return { ...question, options, correctAnswer };
  }).filter(question => question.type === "text" || (question.options.length >= 2 && (question.needsReview || question.options.some(option => normalizeTestOption(option) === normalizeTestOption(question.correctAnswer)))));
  const warnings = [...(result.warnings ?? [])];
  if (removedDuplicates) warnings.push(`${removedDuplicates} повторяющихся вариантов удалено автоматически.`);
  if (!questions.length) throw new Error("После проверки распознанных данных не осталось корректных вопросов.");
  const summary = result.summary.replace(/^\d+(?=\s+(?:вопрос|задан|предлож|пропуск))/i, String(questions.length));
  return { ...result, questions, summary, warnings };
}

function isPrepositionsDe(practice: PdfDocument, keys: PdfDocument) {
  const text = `${practice.text}\n${keys.text}`;
  if (/PREPOSIT(?:ION|ITION)S?\s+DE(?:\s*-\s*KEYS)?/i.test(text)) return true;
  const markers = [
    /Insert the right prepositions/i,
    /Find the common word/i,
    /B19\s*-\s*B22\s*\.\s*Word building/i,
    /A9\s*-\s*A12\s+Use of English/i,
  ];
  return markers.filter(pattern => pattern.test(text)).length >= 3;
}

function mergeRecognizedResults(results: PdfImportResult[], filename: string): PdfImportResult {
  const strategies = results.map((result, index) => ({
    name: `recognized-${index}`,
    label: result.format,
    questions: result.questions,
  }));
  const resolved = resolveQuestionStrategies(strategies);
  const warnings = [...new Set(results.flatMap(result => result.warnings ?? []))];
  if (resolved.conflicts) warnings.unshift(`${resolved.conflicts} конфликтующих ответов отмечены для ручного выбора.`);
  const needsReview = resolved.questions.filter(question => question.needsReview || !question.correctAnswer).length;
  if (needsReview && !warnings.some(warning => /выделены жёлтым|ручн/u.test(warning))) {
    warnings.unshift(`${needsReview} ответов пропущены или неоднозначны: они выделены жёлтым и должны быть заполнены либо исключены преподавателем вручную.`);
  }
  return {
    title: genericTitle(filename),
    format: "КОМБИНИРОВАННЫЙ PDF",
    questions: resolved.questions,
    summary: `${resolved.questions.length} вопросов распознано несколькими структурными обработчиками${needsReview ? `; ${needsReview} требуют ответа преподавателя` : ""}`,
    warnings,
  };
}

function rawQuestionContent(question: ImportedQuestion) {
  return (question.prompt.split("\n").at(-1) ?? question.prompt)
    .replace(/\[____\]/g, " ")
    .replace(dottedBlankPattern, " ");
}

function comparableQuestionContent(question: ImportedQuestion) {
  return comparable(rawQuestionContent(question));
}

function contentIsCovered(content: string, questions: ImportedQuestion[]) {
  const normalized = comparable(content);
  if (!normalized) return false;
  const candidateTokens = new Set(wordTokens(content).map(token => token.normalized).filter(Boolean));
  return questions.some(question => {
    const known = comparableQuestionContent(question);
    if (!known) return false;
    if (known === normalized) return true;
    if (Math.min(known.length, normalized.length) >= 12 && (known.includes(normalized) || normalized.includes(known))) return true;

    // A specialized parser may replace an inline choice group with one blank,
    // while the universal parser keeps the choice words in the prompt. Treat
    // those as the same physical question so the second pass cannot append a
    // duplicate "manual answer" card.
    const knownTokens = new Set(wordTokens(rawQuestionContent(question)).map(token => token.normalized).filter(Boolean));
    if (Math.min(candidateTokens.size, knownTokens.size) < 5) return false;
    let shared = 0;
    for (const token of candidateTokens) if (knownTokens.has(token)) shared++;
    return shared / Math.min(candidateTokens.size, knownTokens.size) >= 0.74;
  });
}

function hasUniversalSupplement(practice: PdfDocument, keys: PdfDocument, specializedQuestions: ImportedQuestion[]) {
  const numberedCandidate = universalNumberedBlocks(practice).some(block => {
    const body = removeLeadingNumber(block.text);
    const hasStructure = universalOptions(body).options.length >= 2
      || (body.match(dottedBlankPattern) ?? []).length > 0
      || Boolean(universalSlashTemplate(block));
    const content = body.replace(dottedBlankPattern, " ");
    return hasStructure && !contentIsCovered(content, specializedQuestions);
  });
  if (numberedCandidate) return true;
  return appendedLineQuestions(practice, keys).some(question => !contentIsCovered(rawQuestionContent(question), specializedQuestions));
}

function importPdfDocuments(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const text = `${practice.text}\n${keys.text}`.toUpperCase();
  const weatherEnvironment = /THE WEATHER\s*[/,]\s*THE ENVIRONMENT/.test(text);
  // `complete` routes describe a whole known document template. Their parser is
  // authoritative for that template (including unanswered questions marked for
  // manual review), so a generic second pass would only manufacture duplicates.
  // Section parsers intentionally stay open to universal supplements because a
  // teacher may combine a familiar section with an unfamiliar one in one PDF.
  const documentLines = [...practice.lines, ...keys.lines];
  const routes: Array<{ matches: boolean; parse: () => PdfImportResult; strict?: boolean; complete?: boolean }> = [
    { matches: weatherEnvironment && /\bADJECTIVES?\b/.test(text), parse: () => parseInlineSlashOptionsPair(practice, keys, filename, "WEATHER ADJECTIVES") },
    { matches: weatherEnvironment && /\bB7\s*-\s*B8\b/.test(text), parse: () => parseCommonWordPair(practice, keys, filename) },
    { matches: weatherEnvironment && /\bPREPOSITIONS?\b/.test(text), parse: () => parseSimpleDottedPair(practice, keys, filename, "WEATHER PREPOSITIONS") },
    { matches: weatherEnvironment && /\bARTICLES?\b/.test(text), parse: () => parseSimpleDottedPair(practice, keys, filename, "WEATHER ARTICLES") },
    { matches: documentLines.some(line => /(?:^|\s)PREPOSITIONS\s+S(?:\s*-\s*KEYS)?\b/i.test(line.text)), parse: () => parsePrepositionsS(practice, keys), complete: true },
    { matches: /ТЕСТ-АНАЛОГ\s+РТ/i.test(text), parse: () => parseExamRt(practice, keys, filename), complete: true },
    { matches: isThreeColumnRevision(practice, keys), parse: () => parseThreeColumnRevision(practice, keys, filename), complete: true },
    { matches: text.includes("SOME SENTENCES CONTAIN A MISTAKE") && text.includes("ARTICLE"), parse: () => parseArticlesOdd(practice, keys, filename), complete: true },
    {
      matches: [...practice.lines, ...keys.lines].some(line => /^\s*[AА]7\s*[-–—]\s*[AА]8\b.*(?:MIXED\s+PRACTICE|REVISION)/iu.test(line.text)),
      parse: () => parseErrorFragmentCards(practice, keys, filename),
      complete: true,
    },
    { matches: text.includes("REVISION CARDS (A5-A6)") || text.includes("A5-A6 REVISION"), parse: () => parseRevisionMultipleChoice(practice, keys, filename), complete: true },
    { matches: /TRAVELLING\.\s*B7\s*-\s*B8/i.test(text), parse: () => parseCommonWordPair(practice, keys, filename) },
    { matches: /TRAVELLING\.\s*PREPOSITIONS/i.test(text), parse: () => parseSimpleDottedPair(practice, keys, filename, "TRAVELLING PREPOSITIONS") },
    { matches: /TRAVELLING\.\s*ARTICLES/i.test(text), parse: () => parseSimpleDottedPair(practice, keys, filename, "TRAVELLING ARTICLES") },
    { matches: isPrepositionsDe(practice, keys), parse: () => parsePrepositionsDe(practice, keys), strict: true },
    { matches: text.includes("ARTICLES WITH NAMES"), parse: () => parseArticles(practice, keys), complete: true },
    { matches: text.includes("A1-A4 REVISION") || text.includes("А1-А4 REVISION"), parse: () => parseA1A4(keys), complete: true },
    { matches: text.includes("QUESTIONS - PRACTICE") || text.includes("QUESTIONS - KEYS"), parse: () => parseQuestions(practice, keys), complete: true },
  ];
  const matchingRoutes = routes.filter(route => route.matches);
  const completeRoute = matchingRoutes.find(route => route.complete || route.strict);
  if (completeRoute) {
    try { return sanitizeResult(completeRoute.parse()); }
    catch (error) {
      if (completeRoute.strict) throw error;
      // A structurally recognized but damaged template may still be partly
      // recoverable by the universal strategies below.
    }
  }
  if (matchingRoutes.length > 1) {
    const results: PdfImportResult[] = [];
    let strictError: unknown;
    for (const route of matchingRoutes) {
      try { results.push(route.parse()); }
      catch (error) { if (route.strict) strictError = error; }
    }
    try { results.push(parseUniversalPair(practice, keys, filename)); }
    catch { /* Specialized structural sections may still be complete. */ }
    if (results.length) return sanitizeResult(mergeRecognizedResults(results, filename));
    if (strictError) throw strictError;
  }
  const specialized = matchingRoutes[0];
  if (specialized) {
    try {
      const specializedResult = sanitizeResult(specialized.parse());
      if (specialized.strict || specialized.complete) return specializedResult;
      if (!hasUniversalSupplement(practice, keys, specializedResult.questions)) return specializedResult;
      try {
        const universalResult = sanitizeResult(parseUniversalPair(practice, keys, filename));
        const specializedIdentities = new Set(specializedResult.questions.map(questionIdentity));
        const supplementalQuestions = universalResult.questions.filter(question => {
          if (specializedIdentities.has(questionIdentity(question))) return true;
          return !contentIsCovered(rawQuestionContent(question), specializedResult.questions);
        });
        if (!supplementalQuestions.length) return specializedResult;
        const merged = sanitizeResult(mergeRecognizedResults([specializedResult, { ...universalResult, questions: supplementalQuestions }], filename));
        const specializedAnswers = new Map(specializedResult.questions.map(question => [questionIdentity(question), normalizeTestOption(question.correctAnswer)]));
        const mergeChangesResult = merged.questions.length !== specializedResult.questions.length
          || merged.questions.some(question => specializedAnswers.get(questionIdentity(question)) !== normalizeTestOption(question.correctAnswer));
        return mergeChangesResult ? merged : specializedResult;
      } catch { return specializedResult; }
    } catch (error) {
      if (specialized.strict) throw error;
      const generic = parseUniversalPair(practice, keys, filename);
      generic.warnings = ["Специализированный разбор шаблона не завершился, поэтому применён универсальный режим.", ...(generic.warnings ?? [])];
      return sanitizeResult(generic);
    }
  }
  return sanitizeResult(parseUniversalPair(practice, keys, filename));
}

export function __importPdfPairFromLinesForTest(
  practiceLines: Array<string | { text: string; boldText?: string; page?: number; y?: number; runs?: PdfRun[] }>,
  keyLines: Array<string | { text: string; boldText?: string; page?: number; y?: number; runs?: PdfRun[] }>,
  filename = "practice.pdf",
) {
  const createDocument = (source: Array<string | { text: string; boldText?: string }>): PdfDocument => {
    const lines = source.map((entry, index): PdfLine => ({
      text: clean(typeof entry === "string" ? entry : entry.text),
      boldText: clean(typeof entry === "string" ? "" : (entry.boldText ?? "")),
      page: typeof entry === "string" ? 1 : (entry.page ?? 1),
      y: typeof entry === "string" ? source.length - index : (entry.y ?? source.length - index),
      runs: typeof entry === "string" ? [] : (entry.runs ?? []),
    }));
    return { text: lines.map(line => line.text).join("\n"), lines, pages: 1, lowTextPages: [] };
  };
  return importPdfDocuments(createDocument(practiceLines), createDocument(keyLines), filename);
}

export async function importPdfPair(practiceFile: File, keysFile: File): Promise<PdfImportResult> {
  if (!practiceFile.name.toLowerCase().endsWith(".pdf") || !keysFile.name.toLowerCase().endsWith(".pdf")) throw new Error("Выберите два файла в формате PDF.");
  if (practiceFile.size > 15 * 1024 * 1024 || keysFile.size > 15 * 1024 * 1024) throw new Error("Размер каждого PDF не должен превышать 15 МБ.");
  const practice = await readPdf(practiceFile);
  const keys = await readPdf(keysFile);
  if (comparable(practice.text).length < 8 || comparable(keys.text).length < 2) throw new Error("В PDF не найден текстовый слой. Для отсканированных страниц сначала выполните OCR (распознавание текста), затем загрузите файлы снова.");
  const result = importPdfDocuments(practice, keys, practiceFile.name);
  const lowText = [
    ...practice.lowTextPages.map(page => `задание: ${page}`),
    ...keys.lowTextPages.map(page => `ключи: ${page}`),
  ];
  if (lowText.length) {
    result.warnings = [`На страницах ${lowText.join(", ")} почти нет текстового слоя. Проверьте распознанные вопросы; для сканов может понадобиться OCR.`, ...(result.warnings ?? [])];
  }
  return result;
}
