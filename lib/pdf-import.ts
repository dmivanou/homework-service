export type ImportedQuestion = {
  type: "test" | "text";
  prompt: string;
  correctAnswer: string;
  options: string[];
  acceptedAnswers: string[];
  points: number;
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
type PdfDocument = { text: string; lines: PdfLine[]; pages: number };
type Block = { number: number; text: string; boldText: string; lines: PdfLine[] };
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
  pdfJsPromise ??= importPublicModule("/pdf.min.mjs?v=5.4.149");
  return pdfJsPromise;
}

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const plain = (value: string) => clean(value).replace(/[’‘]/g, "'").replace(/[–—]/g, "-");
const comparable = (value: string) => plain(value).toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, "");
const normalizeTestOption = (value: string) => value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/[–—−]/g, "-").replace(/\s+/g, " ").trim();

async function readPdf(file: File): Promise<PdfDocument> {
  const pdfjs = await loadPdfJs();
  if (typeof window !== "undefined" && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  const lines: PdfLine[] = [];
  try {
    pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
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
    return { text: lines.map(line => line.text).join("\n"), lines, pages: pageCount };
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
  const bold = comparable(line.boldText.replace(/^A[1-4][.:]?\s*/i, ""));
  return options.find(option => bold.includes(comparable(`${option.number}) ${option.text}`)))
    ?? options.find(option => bold.includes(comparable(option.text)));
}

function removeLeadingNumber(text: string) {
  return clean(text.replace(/^\s*\d{1,3}\.\s*/, ""));
}

function parseA1A4(keys: PdfDocument): PdfImportResult {
  const blocks = numberedBlocks(keys.lines, 0, keys.lines.length, 20).filter(block => block.lines.some(line => /^A1[.:]/.test(line.text)));
  const questions: ImportedQuestion[] = [];
  for (const block of blocks) {
    const firstOption = block.lines.findIndex(line => /^A1[.:]/.test(line.text));
    const passage = removeLeadingNumber(block.lines.slice(0, firstOption).map(line => line.text).join(" "));
    for (const label of ["A1", "A2", "A3", "A4"]) {
      const line = block.lines.find(item => new RegExp(`^${label}[.:]`).test(item.text));
      if (!line) continue;
      const options = splitOptions(line.text.replace(/^A[1-4][.:]\s*/, ""));
      const correct = correctOption(line, options);
      if (!correct || options.length < 2) continue;
      questions.push({
        type: "test",
        prompt: `Текст ${block.number}. Выберите правильный вариант для ${label}.\n${passage}`,
        correctAnswer: correct.text,
        options: options.map(option => option.text),
        acceptedAnswers: [],
        points: 1,
      });
    }
  }
  if (questions.length < 4) throw new Error("Не удалось определить выделенные ответы в файле ключей A1-A4.");
  return { title: "A1-A4 Revision", format: "A1-A4", questions, summary: `${questions.length} вопросов с выбором ответа` };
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
  for (const source of practiceBlocks) {
    const answerBlock = keyBlocks.find(block => block.number === source.number);
    if (!answerBlock) continue;
    const answers = matchInsertedAnswers(source.text, answerBlock.text);
    const blanks = (source.text.match(/\.\.\./g) ?? []).length;
    if (answers.length !== blanks) continue;
    answers.forEach((answer, index) => questions.push({
      type: "text",
      prompt: `Введите артикль или X, если артикль не нужен.\n${markBlank(source.text, index)}`,
      correctAnswer: answer,
      options: [],
      acceptedAnswers: /^x$/i.test(answer) ? ["-", "—", "без артикля", "no article", "ничего"] : [],
      points: 1,
    }));
  }
  if (questions.length < 10) throw new Error("Не удалось сопоставить пропуски с ответами в файле ARTICLES.");
  return { title: "Articles with Names", format: "ARTICLES", questions, summary: `${practiceBlocks.length} предложений, ${questions.length} пропусков` };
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
      spanCount++;
      const markedText = line.text.slice(span.start, span.end);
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

  const sectionOnePractice = blocksInSection(practice, p.one, p.two, 10);
  const sectionOneKeys = blocksInSection(keys, k.one, k.two, 10);
  for (const source of sectionOnePractice) {
    const answer = sectionOneKeys.find(block => block.number === source.number);
    const optionLine = source.lines.find(line => /^1\)/.test(line.text));
    const keyLine = answer?.lines.find(line => /^1\)/.test(line.text));
    if (!optionLine || !keyLine) continue;
    const options = splitOptions(optionLine.text);
    const correct = correctOption(keyLine, options);
    if (!correct) continue;
    const statement = source.lines.slice(0, source.lines.indexOf(optionLine)).map(line => line.text).join(" ");
    questions.push({ type: "test", prompt: removeLeadingNumber(statement), correctAnswer: correct.text, options: options.map(option => option.text), acceptedAnswers: [], points: 1 });
  }

  const practiceDialogues = dialoguePairs(practice.lines, p.two, p.three);
  const keyDialogues = dialoguePairs(keys.lines, k.two, k.three);
  practiceDialogues.forEach((pair, index) => {
    const keyPair = keyDialogues[index];
    const answer = clean(keyPair?.b.text.replace(/^B:\s*/, "") ?? "");
    if (answer && !answer.includes("...")) questions.push({ type: "text", prompt: `${pair.a.text}\n${pair.b.text}`, correctAnswer: answer, options: [], acceptedAnswers: [], points: 1 });
  });

  const sectionThreePractice = blocksInSection(practice, p.three, p.four, 14);
  const sectionThreeKeys = blocksInSection(keys, k.three, k.four, 14);
  for (const source of sectionThreePractice) {
    const answer = sectionThreeKeys.find(block => block.number === source.number);
    if (!answer) continue;
    const isCorrect = /\bOK\s*$/i.test(answer.text);
    questions.push({ type: "test", prompt: `Определите, правильно ли построено предложение.\n${removeLeadingNumber(source.text)}`, correctAnswer: isCorrect ? "Правильно" : "Есть ошибка", options: ["Правильно", "Есть ошибка"], acceptedAnswers: [], points: 1 });
  }

  const sectionFourPractice = blocksInSection(practice, p.four, p.five, 8);
  const sectionFourKeys = blocksInSection(keys, k.four, k.five, 8);
  for (const source of sectionFourPractice) {
    const answer = sectionFourKeys.find(block => block.number === source.number);
    const marker = markedFragmentNumber(answer);
    if (!marker) continue;
    questions.push({ type: "test", prompt: `Найдите ошибочный фрагмент.\n${removeLeadingNumber(source.text)}`, correctAnswer: marker, options: ["1", "2", "3", "4", "5"], acceptedAnswers: [], points: 1 });
  }

  const sectionFivePractice = blocksInSection(practice, p.five, p.six, 15);
  const sectionFiveKeys = blocksInSection(keys, k.five, k.six, 15);
  for (const source of sectionFivePractice) {
    const answer = sectionFiveKeys.find(block => block.number === source.number);
    if (!answer) continue;
    const isCorrect = /\bOK\s*$/i.test(answer.text);
    const oddWord = clean(answer.boldText.replace(/\bOK\b/gi, ""));
    const correctAnswer = isCorrect ? "OK" : oddWord;
    if (!correctAnswer) continue;
    questions.push({ type: "text", prompt: `Введите одно лишнее слово. Если ошибки нет, введите OK.\n${removeLeadingNumber(source.text)}`, correctAnswer, options: [], acceptedAnswers: isCorrect ? ["верно", "правильно"] : [], points: 1 });
  }

  const sectionSixPractice = blocksInSection(practice, p.six, practice.lines.length, 25);
  const sectionSixKeys = blocksInSection(keys, k.six, keys.lines.length, 25);
  for (const source of sectionSixPractice) {
    const answer = sectionSixKeys.find(block => block.number === source.number);
    const correctAnswer = clean(answer?.boldText ?? "");
    if (!correctAnswer) continue;
    questions.push({ type: "text", prompt: `Вставьте одно пропущенное слово.\n${removeLeadingNumber(source.text)}`, correctAnswer, options: [], acceptedAnswers: [], points: 1 });
  }

  if (questions.length < 40) throw new Error("Файл QUESTIONS распознан не полностью. Проверьте, что загружены PRACTICE и KEYS.");
  return { title: "Questions Practice", format: "QUESTIONS", questions, summary: `${questions.length} заданий из 6 разделов` };
}

// Do not let the full stop in `1. ...` become part of the blank itself.
const dottedBlankPattern = /(?<![\p{L}\p{N}])(?:(?:\.\s*){3,}|…(?:\s*[.…])*)/gu;

function flexiblePdfFragment(value: string) {
  const tokens = plain(value).match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!tokens.length) return "[\\s\\p{P}\\p{S}]*";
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
  return result ? result.slice(1).map(value => clean(value) || "X") : [];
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

type UseOfEnglishRow = { number: number; options: string[]; correctAnswer: string };
type UseOfEnglishPassage = { number: number; lines: string[]; rows: UseOfEnglishRow[] };

function parseUseOfEnglishOptionRow(line: PdfLine): UseOfEnglishRow | undefined {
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
  if (!correct) return undefined;
  return { number: Number(rowMatch[1]), options: optionGroups.map(option => option.text), correctAnswer: correct.text };
}

function parseUseOfEnglishPassages(document: PdfDocument, start: number) {
  const passages: UseOfEnglishPassage[] = [];
  let current: UseOfEnglishPassage | null = null;
  for (const line of document.lines.slice(start + 1)) {
    if (/^©?kate\.n\.eng/i.test(line.text)) continue;
    const optionRow = parseUseOfEnglishOptionRow(line);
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

  const slashPractice = blocksInSection(practice, p.one, p.two, 50);
  const slashKeys = blocksInSection(keys, k.one, k.two, 50);
  for (const source of slashPractice) {
    const question = slashQuestion(source, slashKeys.find(block => block.number === source.number));
    if (question) { questions.push(question); counts.slash++; }
  }
  if (counts.slash < slashPractice.length) warnings.push(`${slashPractice.length - counts.slash} заданий из раздела Choose the best option пропущено: ответ не удалось определить однозначно.`);

  const cardPractice = cardItems(practice, p.two, p.three);
  const cardKeys = cardItems(keys, k.two, k.three);
  for (const source of cardPractice) {
    const answer = cardKeys.find(item => item.card === source.card && item.number === source.number);
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    if (matches.length !== 1 || !matches[0]) continue;
    questions.push({
      type: "text",
      prompt: `Раздел 2 · Insert the right prepositions\nКарточка ${source.card}, предложение ${source.number}.\n${markDottedBlank(removeLeadingNumber(source.text))}`,
      correctAnswer: matches[0],
      options: [],
      acceptedAnswers: [],
      points: 1,
    });
    counts.cards++;
  }
  if (counts.cards < cardPractice.length) warnings.push(`${cardPractice.length - counts.cards} пропусков из карточек не сопоставлено с ключами.`);

  const commonPractice = blocksInSection(practice, p.three, p.four, 100);
  const commonKeys = blocksInSection(keys, k.three, k.four, 100);
  for (let index = 0; index + 1 < commonPractice.length; index += 2) {
    const first = commonPractice[index];
    const second = commonPractice[index + 1];
    const firstKey = commonKeys.find(block => block.number === first.number);
    const secondKey = commonKeys.find(block => block.number === second.number);
    const firstAnswers = firstKey ? matchDottedAnswers(first.text, firstKey.text) : [];
    const secondAnswers = secondKey ? matchDottedAnswers(second.text, secondKey.text) : [];
    if (firstAnswers.length !== 1 || secondAnswers.length !== 1 || comparable(firstAnswers[0]) !== comparable(secondAnswers[0])) continue;
    questions.push({
      type: "text",
      prompt: `Раздел 3 · Find the common word\nВведите одно общее слово для двух выражений.\n1) ${markDottedBlank(removeLeadingNumber(first.text))}\n2) ${markDottedBlank(removeLeadingNumber(second.text))}`,
      correctAnswer: firstAnswers[0],
      options: [],
      acceptedAnswers: [],
      points: 1,
    });
    counts.common++;
  }
  const commonPairs = Math.floor(commonPractice.length / 2);
  if (counts.common < commonPairs || commonPractice.length % 2) warnings.push(`${commonPairs - counts.common + commonPractice.length % 2} пар из раздела Find the common word пропущено: общий ответ не совпал.`);

  const buildingPractice = blocksInSection(practice, p.four, p.five, 100);
  const buildingKeys = blocksInSection(keys, k.four, k.five, 100);
  for (const source of buildingPractice) {
    const answer = buildingKeys.find(block => block.number === source.number);
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    if (matches.length !== 1 || !matches[0]) continue;
    questions.push({
      type: "text",
      prompt: `Раздел 4 · Word building\nОбразуйте нужную форму слова в скобках.\n${markDottedBlank(removeLeadingNumber(source.text))}`,
      correctAnswer: matches[0],
      options: [],
      acceptedAnswers: [],
      points: 1,
    });
    counts.building++;
  }
  if (counts.building < buildingPractice.length) warnings.push(`${buildingPractice.length - counts.building} заданий Word building пропущено: форма слова не сопоставлена с ключом.`);

  const usePassages = parseUseOfEnglishPassages(keys, k.five);
  const useRows = usePassages.reduce((total, passage) => total + passage.rows.length, 0);
  for (const passage of usePassages) {
    const text = clean(passage.lines.join(" "));
    for (const row of passage.rows) {
      if (row.options.length !== 5 || !text.match(new RegExp(`${row.number}\\s*\\.\\s*(?:\\.(?:\\s*\\.){2,}|…)`))) continue;
      questions.push({
        type: "test",
        prompt: `Раздел 5 · Use of English\nТекст ${passage.number}, пропуск ${row.number}.\n${markUseOfEnglishBlank(text, row.number)}`,
        correctAnswer: row.correctAnswer,
        options: row.options,
        acceptedAnswers: [],
        points: 1,
      });
      counts.use++;
    }
  }
  if (counts.use < useRows) warnings.push(`${useRows - counts.use} заданий Use of English пропущено: вариант не связан с пропуском.`);

  if (Object.values(counts).some(count => count === 0)) throw new Error("Файл PREPOSITIONS DE распознан не полностью: каждый из пяти разделов должен содержать однозначно проверяемые задания.");
  return {
    title: "Prepositions DE",
    format: "PREPOSITIONS DE",
    questions,
    summary: `${questions.length} заданий: ${counts.slash} с выбором через /, ${counts.cards} пропусков, ${counts.common} пар, ${counts.building} Word building, ${counts.use} Use of English`,
    warnings,
  };
}

type CardBlock = Block & { card: number; order: number };

function cardNumberedBlocks(document: PdfDocument) {
  const blocks: CardBlock[] = [];
  let card = 1;
  for (const line of document.lines) {
    if (/^©?kate\.n\.eng/i.test(line.text)) continue;
    const cardMatch = line.text.match(/^\s*CARD\s+(\d{1,3})\b/i);
    if (cardMatch) { card = Number(cardMatch[1]); continue; }
    const itemMatch = line.text.match(/^\s*(\d{1,3})\.\s*(.+)/);
    if (itemMatch) {
      blocks.push({ card, number: Number(itemMatch[1]), order: blocks.length, text: line.text, boldText: line.boldText, lines: [line] });
      continue;
    }
    const current = blocks.at(-1);
    if (!current || /^(?:REVISION|PREPOSITIONS|ARTICLES|COLLOCATIONS|A7-A8\b)/i.test(line.text)) continue;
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
    if (!correct) { skipped++; continue; }
    questions.push({ type: "test", prompt: `Карточка ${sourceBlock.card} · вопрос ${sourceBlock.number}\n${prompt}`, correctAnswer: correct.text, options, acceptedAnswers: [], points: 1 });
  }
  if (!questions.length) throw new Error("Не удалось определить выделенные ответы в карточках REVISION.");
  return {
    title: genericTitle(filename), format: "REVISION CARDS", questions,
    summary: `${questions.length} вопросов из ${new Set(source.map(block => block.card)).size} карточек`,
    warnings: skipped ? [`${skipped} вопросов пропущено: в ключах не найден один выделенный вариант.`] : [],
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
    if (!markers || markers.size !== 1) { skipped++; failed.push(blockIdentity(sourceBlock)); continue; }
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
    warnings: skipped ? [`${skipped} предложений пропущено: выделенный фрагмент в ключах не определён (${failed.join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

function parseArticlesOdd(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  for (const sourceBlock of source) {
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    if (!answerBlock) { skipped++; continue; }
    const original = removeLeadingNumber(sourceBlock.text);
    const corrected = removeLeadingNumber(answerBlock.text);
    const changed = comparable(original) !== comparable(corrected);
    const marked = clean(answerBlock.boldText.replace(/^\d{1,3}\.\s*/, ""));
    if (changed && !marked) { skipped++; continue; }
    const acceptedAnswers = changed
      ? [zeroArticleVariant(marked), marked.replace(/\bX\b/gi, "-")].filter(value => value && comparable(value) !== comparable(marked))
      : ["верно", "правильно", "ошибки нет"];
    questions.push({
      type: "text",
      prompt: `Карточка ${sourceBlock.card} · Исправьте фрагмент с артиклем. Если ошибки нет, введите OK.\n${original}`,
      correctAnswer: changed ? marked : "OK",
      options: [], acceptedAnswers, points: 1,
    });
  }
  if (!questions.length) throw new Error("Не удалось сопоставить предложения ARTICLES ODD с ключами.");
  return {
    title: genericTitle(filename), format: "ARTICLES ODD", questions,
    summary: `${questions.length} предложений из ${new Set(source.map(block => block.card)).size} карточек`,
    warnings: skipped ? [`${skipped} предложений пропущено: исправление в ключах не определено.`] : [],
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
    if (matches.length !== blankCount || matches.some(answer => !answer)) { skipped += blankCount; failed.push(`${sourceBlock.card}:${sourceBlock.number}`); continue; }
    matches.forEach((rawAnswer, index) => {
      const alternatives = answerAlternatives(rawAnswer);
      const correctAnswer = alternatives[0];
      if (!correctAnswer) { skipped++; return; }
      const acceptedAnswers = alternatives.slice(1);
      if (/^X$/i.test(correctAnswer)) acceptedAnswers.push("-", "—", "без предлога", "без артикля", "ничего");
      questions.push({
        type: "text",
        prompt: `${promptPrefix(sourceBlock, index)}\n${markDottedBlank(removeLeadingNumber(sourceBlock.text), index)}`,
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
    warnings: skipped ? [`${skipped} пропусков пропущено: ответ не удалось определить однозначно (задания ${failed.join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

function parseCommonWordPair(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const { source, answers } = pairedCardBlocks(practice, keys);
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  const failed: number[] = [];
  for (const sourceBlock of source) {
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    const matches = answerBlock ? matchDottedAnswers(sourceBlock.text, answerBlock.text) : [];
    const normalized = [...new Map(matches.map(answer => [comparable(answer), answer])).values()];
    if (matches.length < 2 || normalized.length !== 1) { skipped++; failed.push(sourceBlock.number); continue; }
    questions.push({
      type: "text",
      prompt: `Задание ${sourceBlock.number} · Введите одно общее слово для двух предложений.\n${removeLeadingNumber(sourceBlock.text).replace(dottedBlankPattern, "[____]")}`,
      correctAnswer: normalized[0], options: [], acceptedAnswers: [], points: 1,
    });
  }
  if (!questions.length) throw new Error("Не удалось определить общие слова B7-B8.");
  return {
    title: genericTitle(filename), format: "B7-B8 COMMON WORD", questions, summary: `${questions.length} пар предложений распознано`,
    warnings: skipped ? [`${skipped} пар пропущено: ответы в двух предложениях не совпали (задания ${failed.join(", ")}).`] : [],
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
    const answerBlock = answers.get(blockIdentity(sourceBlock));
    const marked = answerBlock ? options.filter(option => boldContainsChoice(answerBlock.boldText, option)) : [];
    if (marked.length !== 1) { failed.push(sourceBlock.number); continue; }
    const prefix = first.slice(0, firstOption.index);
    const suffix = last.slice((lastOption.index ?? 0) + lastOption[0].length);
    questions.push({
      type: "test",
      prompt: `Задание ${sourceBlock.number} · Выберите подходящее слово.\n${clean(`${prefix}[____]${suffix}`)}`,
      correctAnswer: marked[0], options, acceptedAnswers: [], points: 1,
    });
  }
  if (!questions.length) throw new Error(`Не удалось определить варианты и выделенные ответы в ${format}.`);
  return {
    title: genericTitle(filename), format, questions, summary: `${questions.length} вопросов с выбором ответа распознано`,
    warnings: failed.length ? [`${failed.length} вопросов пропущено: варианты или выделенный ответ не определены (задания ${failed.join(", ")}).`] : [],
  } satisfies PdfImportResult;
}

type ColumnCardBlock = CardBlock & { column: number; columnTitle: string };

function threeColumnCardBlocks(document: PdfDocument) {
  const header = document.lines.find(line => /PREPOSITIONS/i.test(line.text) && /ARTICLES/i.test(line.text) && /COLLOCATIONS/i.test(line.text));
  if (!header?.runs.length) return [];
  const headerStarts = ["PREPOSITIONS", "ARTICLES", "COLLOCATIONS"].map(title => {
    const run = header.runs.find(item => item.text.toUpperCase().includes(title));
    return run?.x;
  });
  if (headerStarts.some(value => value === undefined)) return [];
  const starts = headerStarts as number[];
  const itemStarts: number[] = [];
  for (const line of document.lines) {
    for (const run of line.runs) {
      if (!/^\s*\d{1,3}\.\s*/.test(run.text)) continue;
      if (!itemStarts.some(value => Math.abs(value - run.x) < 18)) itemStarts.push(run.x);
    }
  }
  itemStarts.sort((a, b) => a - b);
  const boundaries = itemStarts.length >= 3 ? [itemStarts[1] - 10, itemStarts[2] - 10] : [starts[1] - 10, starts[2] - 10];
  const titles = ["PREPOSITIONS", "ARTICLES", "COLLOCATIONS"];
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
    if (matches.length !== blankCount) { skipped += blankCount; failed.push(identity(sourceBlock)); continue; }
    matches.forEach((rawAnswer, index) => {
      const alternatives = answerAlternatives(rawAnswer);
      if (!alternatives.length) { skipped++; return; }
      questions.push({
        type: "text",
        prompt: `Карточка ${sourceBlock.card} · ${sourceBlock.columnTitle} · ${sourceBlock.number}\n${markDottedBlank(removeLeadingNumber(sourceBlock.text), index)}`,
        correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1,
      });
    });
  }
  if (!questions.length) throw new Error("Не удалось прочитать трёхколоночные карточки REVISION.");
  return {
    title: genericTitle(filename), format: "REVISION 3-COLUMN", questions, summary: `${questions.length} пропусков распознано`,
    warnings: skipped ? [`${skipped} пропусков пропущено: ключ не сопоставлен (${failed.join(", ")}).`] : [],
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

  const slashPractice = blocksInSection(practice, p.slash, p.conversation, 40);
  const slashKeys = blocksInSection(keys, k.slash, k.conversation, 40);
  for (const source of slashPractice) {
    const question = slashQuestion(source, slashKeys.find(block => block.number === source.number));
    if (question) { questions.push({ ...question, prompt: question.prompt.replace("Раздел 1 · Choose the best option", "Раздел 1 · Choose the correct option") }); counts.slash++; }
  }
  if (counts.slash < slashPractice.length) warnings.push(`${slashPractice.length - counts.slash} slash-заданий пропущено: выделенные варианты неоднозначны.`);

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
    if (matches.length !== 1 || !matches[0]) continue;
    const alternatives = answerAlternatives(matches[0]);
    questions.push({
      type: "text", prompt: `Раздел 3 · Карточка ${source.card}, предложение ${source.number}.\n${markDottedBlank(removeLeadingNumber(source.text))}`,
      correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1,
    });
    counts.cards++;
  }
  if (counts.cards < cardPractice.length) warnings.push(`${cardPractice.length - counts.cards} карточек B1-B3 не сопоставлено с ключами.`);

  const buildingPractice = blocksInSection(practice, p.building, p.common, 30);
  const buildingKeys = blocksInSection(keys, k.building, k.common, 30);
  for (const source of buildingPractice) {
    const answer = buildingKeys.find(block => block.number === source.number);
    const blankCount = (source.text.match(dottedBlankPattern) ?? []).length;
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    if (matches.length !== blankCount) continue;
    matches.forEach((rawAnswer, index) => {
      const alternatives = answerAlternatives(rawAnswer);
      if (!alternatives.length) return;
      questions.push({
        type: "text", prompt: `Раздел 4 · Word building · задание ${source.number}.\n${markDottedBlank(removeLeadingNumber(source.text), index)}`,
        correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1,
      });
      counts.building++;
    });
  }
  const expectedBuilding = buildingPractice.reduce((total, block) => total + (block.text.match(dottedBlankPattern) ?? []).length, 0);
  if (counts.building < expectedBuilding) warnings.push(`${expectedBuilding - counts.building} пропусков Word building не сопоставлено с ключами.`);

  const commonPractice = blocksInSection(practice, p.common, p.use, 20);
  const commonKeys = blocksInSection(keys, k.common, k.use, 20);
  for (const source of commonPractice) {
    const answer = commonKeys.find(block => block.number === source.number);
    const matches = answer ? matchDottedAnswers(source.text, answer.text) : [];
    const normalized = [...new Map(matches.map(value => [comparable(value), value])).values()];
    if (matches.length < 2 || normalized.length !== 1) continue;
    questions.push({
      type: "text", prompt: `Раздел 5 · B7-B8 · Введите общее слово.\n${removeLeadingNumber(source.text).replace(dottedBlankPattern, "[____]")}`,
      correctAnswer: normalized[0], options: [], acceptedAnswers: [], points: 1,
    });
    counts.common++;
  }
  if (counts.common < commonPractice.length) warnings.push(`${commonPractice.length - counts.common} пар B7-B8 не сопоставлено с ключами.`);

  const passages = parseUseOfEnglishPassages(keys, k.use);
  for (const passage of passages) {
    const text = clean(passage.lines.join(" "));
    passage.rows.forEach((row, index) => {
      if (!row.correctAnswer || row.options.length !== 5) return;
      questions.push({
        type: "test", prompt: `Раздел 6 · A9-A12 · Текст ${passage.number}, пропуск ${index + 1}.\n${markBlankByOccurrence(text, index)}`,
        correctAnswer: row.correctAnswer, options: row.options, acceptedAnswers: [], points: 1,
      });
      counts.use++;
    });
  }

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
  const contextA1 = examSharedContext(practice, "A1", /Прочитайте текст.*Выберите/i);
  const contextA9 = examSharedContext(practice, "A9", /Прочитайте текст.*Выберите/i);
  const contextA15 = examSharedContext(practice, "A15", /^NOTTING HILL CARNIVAL/i);

  for (const block of source.filter(item => item.section === "A" && item.number <= 18)) {
    const answerBlock = answers.get(block.label);
    if (!answerBlock) continue;
    if (block.number === 7 || block.number === 8) {
      const marker = markedFragmentNumber({ number: block.number, text: answerBlock.text, boldText: answerBlock.boldText, lines: answerBlock.lines });
      if (!marker) continue;
      questions.push({ type: "test", prompt: `${block.label} · Найдите ошибочный фрагмент.\n${block.text}`, correctAnswer: marker, options: ["1", "2", "3", "4", "5"], acceptedAnswers: [], points: 1 });
      continue;
    }
    const parsed = optionsFromBody(block.text);
    if (parsed.options.length < 2) continue;
    const genericBlock: GenericQuestionBlock = { number: String(block.number), body: block.text, boldText: answerBlock.boldText, options: parsed.options, prompt: parsed.prompt };
    const correct = genericCorrectOption(genericBlock, { ...genericBlock, body: answerBlock.text, boldText: answerBlock.boldText }, undefined);
    if (!correct) continue;
    const shared = block.number <= 4 ? contextA1 : block.number >= 9 && block.number <= 12 ? contextA9 : block.number >= 15 ? contextA15 : "";
    const prompt = [parsed.prompt || `Выберите правильный вариант для ${block.label}.`, shared].filter(Boolean).join("\n");
    questions.push({ type: "test", prompt: `${block.label} · ${prompt}`, correctAnswer: correct.text, options: parsed.options.map(option => option.text), acceptedAnswers: [], points: 1 });
  }

  for (const block of source.filter(item => item.section === "B" && item.number >= 1 && item.number <= 6)) {
    const answerBlock = answers.get(block.label);
    const matches = answerBlock ? matchDottedAnswers(block.text, answerBlock.text) : [];
    if (matches.length !== 1 || !matches[0]) continue;
    const alternatives = answerAlternatives(matches[0]);
    questions.push({ type: "text", prompt: `${block.label} · Заполните пропуск.\n${markDottedBlank(block.text)}`, correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1 });
  }

  for (const block of source.filter(item => item.section === "B" && (item.number === 7 || item.number === 8))) {
    const answerBlock = answers.get(block.label);
    const matches = answerBlock ? matchDottedAnswers(block.text, answerBlock.text) : [];
    const normalized = [...new Map(matches.map(value => [comparable(value), value])).values()];
    if (matches.length < 2 || normalized.length !== 1) continue;
    questions.push({ type: "text", prompt: `${block.label} · Введите одно общее слово.\n${block.text.replace(dottedBlankPattern, "[____]")}`, correctAnswer: normalized[0], options: [], acceptedAnswers: [], points: 1 });
  }

  for (const block of source.filter(item => item.section === "B" && item.number >= 9 && item.number <= 18)) {
    const answerBlock = answers.get(block.label);
    const marked = clean(answerBlock?.lines[0]?.boldText.replace(new RegExp(`^[BВ]\\s*${block.number}\\s*\\.?`, "i"), "") ?? "");
    if (!marked) continue;
    questions.push({ type: "text", prompt: `${block.label} · Выпишите одно лишнее слово.\n${block.text}`, correctAnswer: marked, options: [], acceptedAnswers: [], points: 1 });
  }

  const wordBuildingText = plain(keys.text);
  const firstBuildingMarker = practice.text.search(/\(\s*[BВ]\s*19\s*\)/iu);
  const legacyBuildingStart = practice.text.search(/Nowadays museums/i);
  const buildingStart = legacyBuildingStart >= 0 ? legacyBuildingStart : Math.max(0, firstBuildingMarker - 350);
  const wordBuildingPrompt = clean(practice.text.slice(buildingStart));
  for (let number = 19; number <= 22; number++) {
    const answerAfterStem = new RegExp(`\\(\\s*[BВ]\\s*${number}\\s*\\)\\s*\\(\\s*[^)]+\\)\\s*([\\p{L}/-]+)`, "iu");
    const answerBeforeStem = new RegExp(`\\(\\s*[BВ]\\s*${number}\\s*\\)\\s*([\\p{L}/-]+)\\s*\\(\\s*[^)]+\\)`, "iu");
    const rawAnswer = wordBuildingText.match(answerAfterStem)?.[1] ?? wordBuildingText.match(answerBeforeStem)?.[1] ?? "";
    const alternatives = answerAlternatives(rawAnswer);
    if (!alternatives.length) continue;
    questions.push({
      type: "text", prompt: `B${number} · Образуйте однокоренное слово.\n${wordBuildingPrompt.replace(new RegExp(`(\\(\\s*[BВ]\\s*${number}\\s*\\))\\s*(?:\\.\\s*){3,}`, "iu"), "$1 [____]")}`,
      correctAnswer: alternatives[0], options: [], acceptedAnswers: alternatives.slice(1), points: 1,
    });
  }

  const expected = 40;
  if (!questions.length) throw new Error("Не удалось сопоставить задания теста-аналога РТ с ключами.");
  if (questions.length < expected) warnings.push(`${expected - questions.length} заданий РТ пропущено: ключ не удалось определить однозначно.`);
  return { title: genericTitle(filename), format: "ТЕСТ-АНАЛОГ РТ", questions, summary: `${questions.length} из ${expected} заданий распознано`, warnings } satisfies PdfImportResult;
}

type GenericOption = { marker: string; text: string };
type GenericQuestionBlock = { number: string; body: string; boldText: string; options: GenericOption[]; prompt: string };

function genericQuestionBlocks(document: PdfDocument) {
  const rawBlocks: Array<{ number: string; lines: PdfLine[] }> = [];
  for (const line of document.lines) {
    const start = line.text.match(/^\s*(?:(?:question|вопрос)\s+(\d{1,3})\s*[.):]|(\d{1,3})\.)\s+(.+)/i);
    if (start) {
      rawBlocks.push({ number: start[1] ?? start[2], lines: [{ ...line, text: start[3] }] });
    } else if (rawBlocks.length) {
      rawBlocks[rawBlocks.length - 1].lines.push(line);
    }
  }

  return rawBlocks.map(block => {
    const body = clean(block.lines.map(line => line.text).join(" "));
    const boldText = clean(block.lines.map(line => line.boldText).filter(Boolean).join(" "));
    const optionPattern = /(?:^|\s)([A-HА-З]|\d{1,2})\s*[).:]\s+/giu;
    const matches = [...body.matchAll(optionPattern)];
    const options: GenericOption[] = [];
    for (let index = 0; index < matches.length; index++) {
      const match = matches[index];
      const leading = match[0].length - match[0].trimStart().length;
      const markerStart = (match.index ?? 0) + leading;
      const textStart = (match.index ?? 0) + match[0].length;
      const next = matches[index + 1];
      const nextLeading = next ? next[0].length - next[0].trimStart().length : 0;
      const textEnd = next ? (next.index ?? body.length) + nextLeading : body.length;
      const value = clean(body.slice(textStart, textEnd));
      if (value) options.push({ marker: match[1].toUpperCase(), text: value });
      if (markerStart < 0) break;
    }
    const first = matches[0];
    const firstLeading = first ? first[0].length - first[0].trimStart().length : 0;
    const promptEnd = first ? (first.index ?? body.length) + firstLeading : body.length;
    return { number: block.number, body, boldText, options, prompt: clean(body.slice(0, promptEnd)) };
  }).filter(block => block.prompt && block.options.length >= 2 && block.options.length <= 8);
}

function genericAnswerMap(document: PdfDocument) {
  const answers = new Map<string, string>();
  for (const line of document.lines) {
    const source = plain(line.text);
    const pattern = /(?:^|\s)(\d{1,3})\s*(?:[.):]|-|\s)\s*([A-HА-З]|\d{1,2})(?=\s|$)/giu;
    for (const match of source.matchAll(pattern)) answers.set(String(Number(match[1])), match[2].toUpperCase());
  }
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
  const bold = comparable(keyBlock.boldText);
  if (!bold) return undefined;
  const markedMatches = block.options.filter(option => bold.includes(comparable(`${option.marker}) ${option.text}`)));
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
  const occurrenceKey = (number: string, occurrence: number) => `${String(Number(number))}:${occurrence}`;
  const indexedKeys = new Map<string, GenericQuestionBlock>();
  const keyOccurrences = new Map<string, number>();
  for (const block of keyBlockList) {
    const normalizedNumber = String(Number(block.number));
    const occurrence = (keyOccurrences.get(normalizedNumber) ?? 0) + 1;
    keyOccurrences.set(normalizedNumber, occurrence);
    indexedKeys.set(occurrenceKey(normalizedNumber, occurrence), block);
  }
  const compactAnswers = genericAnswerMap(keys);
  const sourceNumberCounts = new Map<string, number>();
  for (const block of sourceBlocks) {
    const normalizedNumber = String(Number(block.number));
    sourceNumberCounts.set(normalizedNumber, (sourceNumberCounts.get(normalizedNumber) ?? 0) + 1);
  }
  const sourceOccurrences = new Map<string, number>();
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  for (const block of sourceBlocks) {
    const normalizedNumber = String(Number(block.number));
    const occurrence = (sourceOccurrences.get(normalizedNumber) ?? 0) + 1;
    sourceOccurrences.set(normalizedNumber, occurrence);
    const compactAnswer = sourceNumberCounts.get(normalizedNumber) === 1 ? compactAnswers.get(normalizedNumber) : undefined;
    const correct = genericCorrectOption(block, indexedKeys.get(occurrenceKey(normalizedNumber, occurrence)), compactAnswer);
    if (!correct) { skipped++; continue; }
    questions.push({ type: "test", prompt: block.prompt, correctAnswer: correct.text, options: block.options.map(option => option.text), acceptedAnswers: [], points: 1 });
  }
  if (!questions.length) throw new Error("Не удалось надёжно сопоставить вопросы и ответы. Проверьте, что в первом PDF есть нумерованные вопросы с вариантами, а во втором — ключи или выделенные ответы.");
  const warnings = skipped ? [`${skipped} вопросов пропущено: для них не найден однозначный ключ.`] : [];
  return { title: genericTitle(filename), format: "УНИВЕРСАЛЬНЫЙ PDF", questions, summary: `${questions.length} вопросов распознано`, warnings };
}

type AlignedBlockPair = { source: CardBlock; answer?: CardBlock };

function isStandaloneNumericOptionRow(value: string) {
  const markers = [...value.matchAll(/(?:^|\s)(\d{1,2})\s*[).:]\s+/g)].map(match => Number(match[1]));
  return markers.length >= 3 && markers.every((number, index) => number === index + 1);
}

function layoutNumberedBlocks(document: PdfDocument) {
  const blocks: CardBlock[] = [];
  for (const line of document.lines) {
    if (isStandaloneNumericOptionRow(line.text)) continue;
    const runs = [...line.runs].sort((a, b) => a.x - b.x);
    const starts = runs.map((run, index) => ({ index, match: run.text.match(/^\s*(\d{1,3})\.\s*(.*)/) })).filter(item => item.match);
    if (starts.length < 2) continue;
    starts.forEach((start, position) => {
      const segment = runs.slice(start.index, starts[position + 1]?.index ?? runs.length);
      const text = clean(segment.map(run => run.text).join(" "));
      const boldText = clean(segment.filter(run => run.bold).map(run => run.text).join(" "));
      blocks.push({ card: line.page, number: Number(start.match![1]), order: blocks.length, text, boldText, lines: [{ ...line, text, boldText, runs: segment }] });
    });
  }
  return blocks;
}

function inlineNumberedBlocks(document: PdfDocument) {
  const blocks: CardBlock[] = [];
  for (const line of document.lines) {
    const matches = [...line.text.matchAll(/(?:^|\s)(\d{1,3})\.\s+/g)];
    if (matches.length < 2) continue;
    matches.forEach((match, index) => {
      const start = (match.index ?? 0) + (match[0].length - match[0].trimStart().length);
      const end = matches[index + 1]?.index ?? line.text.length;
      const text = clean(line.text.slice(start, end));
      blocks.push({ card: line.page, number: Number(match[1]), order: blocks.length, text, boldText: "", lines: [{ ...line, text, boldText: "" }] });
    });
  }
  return blocks;
}

function universalNumberedBlocks(document: PdfDocument) {
  const ordinary = cardNumberedBlocks(document).filter(block => !isStandaloneNumericOptionRow(block.lines[0]?.text ?? block.text));
  const layout = layoutNumberedBlocks(document);
  if (layout.length > ordinary.length * 1.2) return layout;
  const inline = inlineNumberedBlocks(document);
  if (!inline.length) return ordinary;
  const combined = [...ordinary, ...inline];
  return [...new Map(combined.map(block => [`${block.lines[0]?.page}:${comparable(block.text)}`, block])).values()]
    .map((block, order) => ({ ...block, order }));
}

function interleavedNumericChoiceQuestions(practice: PdfDocument, keys: PdfDocument) {
  type ChoiceRow = { number: number; prompt: string; options: GenericOption[]; optionLine: PdfLine };
  const collect = (document: PdfDocument) => {
    const rows: ChoiceRow[] = [];
    for (let index = 0; index + 1 < document.lines.length; index++) {
      const promptMatch = document.lines[index].text.match(/^\s*(\d{1,3})\.\s*(.+)/);
      if (!promptMatch || isStandaloneNumericOptionRow(document.lines[index].text)) continue;
      const optionLine = document.lines[index + 1];
      if (!isStandaloneNumericOptionRow(optionLine.text)) continue;
      const parsed = universalOptions(optionLine.text.replace(/^\s*1\s*[).:]\s+/, "A) "));
      if (parsed.options.length < 3) continue;
      rows.push({ number: Number(promptMatch[1]), prompt: clean(promptMatch[2]), options: parsed.options, optionLine });
    }
    return rows;
  };
  const source = collect(practice);
  const answers = collect(keys);
  if (!source.length || source.length !== answers.length) return { questions: [] as ImportedQuestion[], candidates: source.length, skipped: source.length };
  let skipped = 0;
  const questions = source.flatMap((row, index) => {
    const key = answers[index];
    if (row.number !== key.number || comparableExerciseBody(row.prompt) !== comparableExerciseBody(key.prompt)) { skipped++; return []; }
    const directMarker = key.optionLine.boldText.match(/(?:^|\s)([1-9])\s*[).:]\s*/)?.[1];
    const direct = directMarker ? row.options[Number(directMarker) - 1] : undefined;
    const marked = direct ? [direct] : row.options.filter(option => boldContainsChoice(key.optionLine.boldText, option.text));
    if (marked.length !== 1) { skipped++; return []; }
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

function genericUseOfEnglishQuestions(practice: PdfDocument, keys: PdfDocument) {
  type StructuralPassage = { number: number; lines: string[]; rows: UseOfEnglishRow[] };
  const numberedBlank = /(?:^|\s)[1-8]\s*\.\s*(?:…|\.(?:\s*\.){2,})/;
  const collect = (document: PdfDocument, includeAnswers: boolean) => {
    const passages: StructuralPassage[] = [];
    let current: StructuralPassage | null = null;
    for (const line of document.lines) {
      if (/^©?kate\.n\.eng/i.test(line.text)) continue;
      const row = includeAnswers ? parseUseOfEnglishOptionRow(line) : undefined;
      if (row && current) { current.rows.push(row); continue; }
      if (/^\s*[1-8]\s+(?![.…])/.test(line.text) && line.runs.length >= 4) continue;
      const start = line.text.match(/^\s*(\d{1,3})\.\s*(.+)/);
      if (start && numberedBlank.test(start[2])) {
        if (current) passages.push(current);
        current = { number: Number(start[1]), lines: [start[2]], rows: [] };
        continue;
      }
      if (current && !/^(?:[A-ZА-Я0-9 -]+(?:PRACTICE|KEYS)|CARD\b)/.test(line.text)) current.lines.push(line.text);
    }
    if (current) passages.push(current);
    return passages;
  };
  const source = collect(practice, false);
  const answers = collect(keys, true);
  if (!source.length || source.length !== answers.length) return { questions: [] as ImportedQuestion[], candidates: 0, skipped: 0 };
  const questions: ImportedQuestion[] = [];
  let candidates = 0;
  let skipped = 0;
  source.forEach((passage, index) => {
    const answer = answers[index];
    const sourceText = clean(passage.lines.join(" "));
    const answerText = clean(answer.lines.join(" "));
    if (passage.number !== answer.number || comparableExerciseBody(sourceText) !== comparableExerciseBody(answerText)) return;
    candidates += answer.rows.length;
    for (const row of answer.rows) {
      const marker = new RegExp(`(?:^|\\s)${row.number}\\s*\\.\\s*(?:…|\\.(?:\\s*\\.){2,})`);
      if (!marker.test(sourceText)) { skipped++; continue; }
      questions.push({
        type: "test",
        prompt: `Текст ${passage.number}, пропуск ${row.number}.\n${markUseOfEnglishBlank(sourceText, row.number)}`,
        correctAnswer: row.correctAnswer,
        options: row.options,
        acceptedAnswers: [], points: 1,
      });
    }
  });
  return { questions, candidates, skipped };
}

function alignedNumberedBlocks(practice: PdfDocument, keys: PdfDocument): AlignedBlockPair[] {
  const source = universalNumberedBlocks(practice);
  const answerBlocks = universalNumberedBlocks(keys);
  const sameSequence = source.length === answerBlocks.length
    && source.every((block, index) => block.number === answerBlocks[index]?.number);
  if (sameSequence) return source.map((block, index) => ({ source: block, answer: answerBlocks[index] }));

  const occurrences = (blocks: CardBlock[]) => {
    const counts = new Map<number, number>();
    return blocks.map(block => {
      const occurrence = (counts.get(block.number) ?? 0) + 1;
      counts.set(block.number, occurrence);
      return { block, key: `${block.number}:${occurrence}` };
    });
  };
  const answers = new Map(occurrences(answerBlocks).map(item => [item.key, item.block]));
  return occurrences(source).map(item => ({ source: item.block, answer: answers.get(item.key) }));
}

function universalOptions(body: string) {
  const pattern = /(?:^|\s)([A-HА-З]|\d{1,2})\s*[).:]\s+/giu;
  const matches = [...body.matchAll(pattern)];
  if (matches.length < 2 || matches.length > 8) return { prompt: body, options: [] as GenericOption[] };
  const options = matches.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const next = matches[index + 1];
    const end = next?.index ?? body.length;
    return { marker: match[1].toUpperCase(), text: clean(body.slice(start, end)) };
  }).filter(option => option.text);
  return { prompt: clean(body.slice(0, matches[0].index)), options };
}

function universalSlashQuestion(source: CardBlock, answer: CardBlock | undefined) {
  if (!answer || !source.text.includes("/")) return undefined;
  const body = removeLeadingNumber(source.text);
  const pattern = /([\p{L}\p{N}][\p{L}\p{N}'’ -]{0,35}?)\s*\/\s*([\p{L}\p{N}][\p{L}\p{N}'’ -]{0,35}?)(?=[,.;!?)]|\s+(?:to|in|on|at|for|with|from|of|the|a|an|is|are|was|were|has|have|had|will|would|can|could|should|may|might|must)\b|$)/giu;
  const matches = [...body.matchAll(pattern)];
  if (matches.length !== 1) return undefined;
  const options = [clean(matches[0][1]), clean(matches[0][2])];
  const marked = options.filter(option => boldContainsChoice(answer.boldText, option));
  if (marked.length !== 1) return undefined;
  const start = matches[0].index ?? 0;
  const prompt = clean(`${body.slice(0, start)}[____]${body.slice(start + matches[0][0].length)}`);
  return { type: "test" as const, prompt, correctAnswer: marked[0], options, acceptedAnswers: [], points: 1 };
}

function reliableBoldAnswer(block: CardBlock | undefined) {
  if (!block) return "";
  const candidates = block.lines.flatMap(line => {
    const value = clean(line.boldText
      .replace(/^\s*\d{1,3}\s*[.):]?\s*/, "")
      .replace(/\s+(?:TEXT|CARD)\s+\d{1,3}\b.*$/i, "")
      .replace(/\s+©.*$/i, "")
      .replace(/^[\p{P}\p{S}\s]+/u, ""));
    return value ? [value] : [];
  }).filter(value => value.length <= 100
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
  if (!beforeTokens.length || keyTokens.length < 2 || keyTokens.length > 10) return "";
  const folded = (value: string) => comparable(value);
  for (let anchorLength = Math.min(3, beforeTokens.length); anchorLength >= 1; anchorLength--) {
    const anchor = beforeTokens.slice(-anchorLength).map(folded);
    for (let start = 0; start + anchor.length < keyTokens.length; start++) {
      if (!anchor.every((token, index) => token === folded(keyTokens[start + index]))) continue;
      const answerStart = start + anchor.length;
      let answerEnd = keyTokens.length;
      if (afterTokens.length) {
        const next = folded(afterTokens[0]);
        const found = keyTokens.findIndex((token, index) => index >= answerStart && folded(token) === next);
        if (found >= 0) answerEnd = found;
      }
      const answer = keyTokens.slice(answerStart, answerEnd);
      if (answer.length >= 1 && answer.length <= 3) return clean(answer.join(" "));
    }
  }
  return "";
}

function structuralQuestions(practice: PdfDocument, keys: PdfDocument) {
  const questions: ImportedQuestion[] = [];
  const allAnswers = universalNumberedBlocks(keys);
  const answerCandidates = (source: CardBlock, preferred?: CardBlock) => {
    const candidates = [preferred, ...allAnswers.filter(block => block.number === source.number && block !== preferred)].filter((block): block is CardBlock => Boolean(block));
    return [...new Map(candidates.map(block => [`${block.lines[0]?.page}:${block.order}:${comparable(block.text)}`, block])).values()];
  };
  let candidates = 0;
  let skipped = 0;
  for (const { source, answer } of alignedNumberedBlocks(practice, keys)) {
    const sourceText = trimTrailingExerciseMetadata(source.text);
    const answerText = answer ? trimTrailingExerciseMetadata(answer.text) : "";
    const body = removeLeadingNumber(sourceText);
    const parsed = universalOptions(body);
    if (parsed.options.length >= 2) {
      candidates++;
      const genericBlock: GenericQuestionBlock = { number: String(source.number), body, boldText: source.boldText, options: parsed.options, prompt: parsed.prompt };
      const optionFor = (candidate: CardBlock) => {
        const candidateBody = removeLeadingNumber(trimTrailingExerciseMetadata(candidate.text));
        const keyBlock: GenericQuestionBlock = { number: String(candidate.number), body: candidateBody, boldText: candidate.boldText, options: [], prompt: parsed.prompt };
        const directMarker = candidateBody.match(/^\s*([A-HА-З]|\d{1,2})\s*[).:]\s*/i)?.[1];
        return genericCorrectOption(genericBlock, keyBlock, directMarker);
      };
      let correct = answer ? optionFor(answer) : undefined;
      if (!correct) {
        const possible = answerCandidates(source, answer).flatMap(candidate => {
          const option = optionFor(candidate);
          return option ? [option] : [];
        });
        const unique = [...new Map(possible.map(option => [normalizeTestOption(option.text), option])).values()];
        correct = unique.length === 1 ? unique[0] : undefined;
      }
      if (correct) questions.push({ type: "test", prompt: parsed.prompt || body, correctAnswer: correct.text, options: parsed.options.map(option => option.text), acceptedAnswers: [], points: 1 });
      else skipped++;
      continue;
    }

    const slash = universalSlashQuestion(source, answer);
    if (slash) { candidates++; questions.push(slash); continue; }

    const blankCount = (sourceText.match(dottedBlankPattern) ?? []).length;
    if (blankCount) {
      candidates += blankCount;
      let matches = answer ? matchDottedAnswers(sourceText, answerText) : [];
      if (answer && matches.length !== blankCount) {
        const withoutHints = sourceText.replace(/\s*\([A-ZА-Я][A-ZА-Я -]{1,30}\)/gu, "");
        matches = matchDottedAnswers(withoutHints, answerText);
      }
      if (matches.length !== blankCount) {
        const possible = answerCandidates(source, answer).flatMap(candidate => {
          const candidateText = trimTrailingExerciseMetadata(candidate.text);
          let found = matchDottedAnswers(sourceText, candidateText);
          if (found.length !== blankCount) {
            const withoutHints = sourceText.replace(/\s*\([A-ZА-Я][A-ZА-Я -]{1,30}\)/gu, "");
            found = matchDottedAnswers(withoutHints, candidateText);
          }
          return found.length === blankCount ? [found] : [];
        });
        const unique = [...new Map(possible.map(found => [found.map(comparable).join("|"), found])).values()];
        if (unique.length === 1) matches = unique[0];
      }
      if (matches.length !== blankCount && blankCount === 1) {
        const compact = answerCandidates(source, answer).map(candidate => compactDottedAnswer(sourceText, trimTrailingExerciseMetadata(candidate.text))).filter(Boolean);
        const unique = [...new Map(compact.map(value => [comparable(value), value])).values()];
        if (unique.length === 1) matches = [unique[0]];
      }
      if (matches.length !== blankCount || matches.some(value => !value)) { skipped += blankCount; continue; }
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
      const preferredMarkers = markedFragmentNumbers(answer);
      let markers = preferredMarkers?.size === 1 ? [...preferredMarkers] : [];
      if (!markers.length) {
        const possible = answerCandidates(source, answer).flatMap(candidate => {
          const candidateMarkers = markedFragmentNumbers(candidate);
          return candidateMarkers?.size === 1 ? [...candidateMarkers] : [];
        });
        markers = [...new Set(possible)];
      }
      if (markers.length === 1) {
        questions.push({ type: "test", prompt: `Найдите ошибочный фрагмент.\n${body}`, correctAnswer: markers[0], options: ["1", "2", "3", "4", "5"], acceptedAnswers: [], points: 1 });
      } else skipped++;
      continue;
    }

    const markedFor = (candidate: CardBlock) => {
      const candidateBody = removeLeadingNumber(trimTrailingExerciseMetadata(candidate.text));
      const marked = reliableBoldAnswer(candidate);
      return marked && comparableExerciseBody(candidateBody) === comparableExerciseBody(body) ? marked : "";
    };
    const preferredMarked = answer ? markedFor(answer) : "";
    const markedAnswers = preferredMarked ? [preferredMarked] : [...new Map(answerCandidates(source, answer)
      .map(markedFor).filter(Boolean).map(marked => [comparable(marked), marked])).values()];
    if (markedAnswers.length === 1) {
      candidates++;
      questions.push({ type: "text", prompt: `Введите выделенное в ключе слово или выражение.\n${body}`, correctAnswer: markedAnswers[0], options: [], acceptedAnswers: [], points: 1 });
    }
  }
  return { questions, candidates, skipped };
}

function stripPdfDecoration(value: string) {
  return clean(value.replace(/^\s*[o●○]\s*/u, ""));
}

function appendedLineQuestions(practice: PdfDocument, keys: PdfDocument) {
  const questions: ImportedQuestion[] = [];
  const used = new Set<string>();
  for (const sourceLine of practice.lines) {
    const source = stripPdfDecoration(sourceLine.text);
    if (source.length < 12 || /^(?:©|CARD\b|A\d+\b|B\d+\b|\*|Choose\b)/i.test(source) || (source === source.toUpperCase() && !/[?.!]$/.test(source))) continue;
    const sourceFolded = plain(source).toLocaleLowerCase("en-US");
    const matches = keys.lines.filter(line => line.page === sourceLine.page).flatMap(line => {
      const key = stripPdfDecoration(line.text);
      const keyFolded = plain(key).toLocaleLowerCase("en-US");
      if (!keyFolded.startsWith(sourceFolded) || keyFolded === sourceFolded) return [];
      const suffix = clean(key.slice(source.length).replace(/^\s*[o●○]\s*/u, ""));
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

function mergeUniqueQuestions(groups: ImportedQuestion[][]) {
  const seen = new Set<string>();
  return groups.flat().filter(question => {
    const content = question.prompt.split("\n").at(-1) ?? question.prompt;
    const contentKey = comparable(content.replace(/\[____\]|…|\.{3,}/g, ""));
    const key = `${contentKey}:${normalizeTestOption(question.correctAnswer)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
  const tabular = appendedLineQuestions(practice, keys);
  const combinedStructural = mergeUniqueQuestions([interleaved.questions, structural.questions]);
  const primary = useOfEnglish.questions.length ? useOfEnglish.questions : combinedStructural.length ? combinedStructural : generic;
  const effectiveTabular = tabular.length >= 5 || !primary.length ? tabular : [];
  const spelling = primary.length || effectiveTabular.length ? [] : spellingDifferenceQuestions(practice, keys);
  const questions = mergeUniqueQuestions([primary, effectiveTabular, spelling]);
  if (!questions.length) throw new Error("Не удалось надёжно сопоставить задания и ключи. Убедитесь, что PDF содержит текстовый слой, а в ключах ответы выделены, вписаны в пропуски или добавлены справа от заданий.");
  const warnings = useOfEnglish.questions.length || combinedStructural.length ? [] : [...genericWarnings];
  if (useOfEnglish.questions.length && useOfEnglish.skipped) warnings.push(`${useOfEnglish.skipped} пропусков в текстах с таблицей вариантов пропущено: ключ не определён однозначно.`);
  if (!useOfEnglish.questions.length && interleaved.questions.length && interleaved.skipped) warnings.push(`${interleaved.skipped} вопросов с числовыми вариантами пропущено: выделенный ключ не определён однозначно.`);
  if (!useOfEnglish.questions.length && structural.questions.length && structural.skipped) warnings.push(`${structural.skipped} структурных элементов пропущено: ответ не удалось определить однозначно.`);
  const modes = [useOfEnglish.questions.length ? "тексты с таблицами вариантов" : "", !useOfEnglish.questions.length && interleaved.questions.length ? "числовые варианты" : "", !useOfEnglish.questions.length && !combinedStructural.length && generic.length ? "варианты" : "", !useOfEnglish.questions.length && structural.questions.length ? "структурные задания" : "", effectiveTabular.length ? "табличные строки" : "", spelling.length ? "исправления" : ""].filter(Boolean);
  return {
    title: genericTitle(filename), format: "УНИВЕРСАЛЬНЫЙ PDF", questions,
    summary: `${questions.length} вопросов распознано (${modes.join(", ")})`, warnings,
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
  }).filter(question => question.type === "text" || (question.options.length >= 2 && question.options.some(option => normalizeTestOption(option) === normalizeTestOption(question.correctAnswer))));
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

function importPdfDocuments(practice: PdfDocument, keys: PdfDocument, filename: string) {
  const text = `${practice.text}\n${keys.text}`.toUpperCase();
  const weatherEnvironment = /THE WEATHER\s*[/,]\s*THE ENVIRONMENT/.test(text);
  if (weatherEnvironment && /\bADJECTIVES?\b/.test(text)) return sanitizeResult(parseInlineSlashOptionsPair(practice, keys, filename, "WEATHER ADJECTIVES"));
  if (weatherEnvironment && /\bB7\s*-\s*B8\b/.test(text)) return sanitizeResult(parseCommonWordPair(practice, keys, filename));
  if (weatherEnvironment && /\bPREPOSITIONS?\b/.test(text)) return sanitizeResult(parseSimpleDottedPair(practice, keys, filename, "WEATHER PREPOSITIONS"));
  if (weatherEnvironment && /\bARTICLES?\b/.test(text)) return sanitizeResult(parseSimpleDottedPair(practice, keys, filename, "WEATHER ARTICLES"));
  if (/PREPOSITIONS\s+S(?:\s*-\s*KEYS)?\b/i.test(text)) return sanitizeResult(parsePrepositionsS(practice, keys));
  if (/ТЕСТ-АНАЛОГ\s+РТ/i.test(text)) return sanitizeResult(parseExamRt(practice, keys, filename));
  if (text.includes("PREPOSITIONS") && text.includes("ARTICLES") && text.includes("COLLOCATIONS") && text.includes("CARD 3")) {
    return sanitizeResult(parseThreeColumnRevision(practice, keys, filename));
  }
  if (text.includes("SOME SENTENCES CONTAIN A MISTAKE") && text.includes("ARTICLE")) return sanitizeResult(parseArticlesOdd(practice, keys, filename));
  if (text.includes("A7-A8 REVISION") || text.includes("А7-А8 REVISION")) return sanitizeResult(parseErrorFragmentCards(practice, keys, filename));
  if (text.includes("REVISION CARDS (A5-A6)") || text.includes("A5-A6 REVISION")) return sanitizeResult(parseRevisionMultipleChoice(practice, keys, filename));
  if (/TRAVELLING\.\s*B7\s*-\s*B8/i.test(text)) return sanitizeResult(parseCommonWordPair(practice, keys, filename));
  if (/TRAVELLING\.\s*PREPOSITIONS/i.test(text)) return sanitizeResult(parseSimpleDottedPair(practice, keys, filename, "TRAVELLING PREPOSITIONS"));
  if (/TRAVELLING\.\s*ARTICLES/i.test(text)) return sanitizeResult(parseSimpleDottedPair(practice, keys, filename, "TRAVELLING ARTICLES"));
  if (isPrepositionsDe(practice, keys)) return sanitizeResult(parsePrepositionsDe(practice, keys));
  try {
    if (text.includes("ARTICLES WITH NAMES")) return sanitizeResult(parseArticles(practice, keys));
    if (text.includes("A1-A4 REVISION") || text.includes("А1-А4 REVISION")) return sanitizeResult(parseA1A4(keys));
    if (text.includes("QUESTIONS - PRACTICE") || text.includes("QUESTIONS - KEYS")) return sanitizeResult(parseQuestions(practice, keys));
  } catch {
    const generic = parseUniversalPair(practice, keys, filename);
    generic.warnings = ["Специализированный разбор шаблона не завершился, поэтому применён универсальный режим.", ...(generic.warnings ?? [])];
    return sanitizeResult(generic);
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
    return { text: lines.map(line => line.text).join("\n"), lines, pages: 1 };
  };
  return importPdfDocuments(createDocument(practiceLines), createDocument(keyLines), filename);
}

export async function importPdfPair(practiceFile: File, keysFile: File): Promise<PdfImportResult> {
  if (!practiceFile.name.toLowerCase().endsWith(".pdf") || !keysFile.name.toLowerCase().endsWith(".pdf")) throw new Error("Выберите два файла в формате PDF.");
  if (practiceFile.size > 15 * 1024 * 1024 || keysFile.size > 15 * 1024 * 1024) throw new Error("Размер каждого PDF не должен превышать 15 МБ.");
  const [practice, keys] = await Promise.all([readPdf(practiceFile), readPdf(keysFile)]);
  if (comparable(practice.text).length < 40 || comparable(keys.text).length < 10) throw new Error("В PDF не найден текстовый слой. Для отсканированных страниц сначала выполните OCR (распознавание текста), затем загрузите файлы снова.");
  return importPdfDocuments(practice, keys, practiceFile.name);
}
