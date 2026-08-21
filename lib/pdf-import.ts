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

async function readPdf(file: File): Promise<PdfDocument> {
  const pdfjs = await loadPdfJs();
  if (typeof window !== "undefined" && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true }).promise;
  const lines: PdfLine[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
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
  }
  return { text: lines.map(line => line.text).join("\n"), lines, pages: pdf.numPages };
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
  const matches = block.options.filter(option => bold.includes(comparable(`${option.marker}) ${option.text}`)) || bold.includes(comparable(option.text)));
  return matches.length === 1 ? matches[0] : undefined;
}

function genericTitle(filename: string) {
  return clean(filename.replace(/\.pdf$/i, "").replace(/\s*[-–—]?\s*(practice|revision|keys?)\s*$/i, "")) || "Задание из PDF";
}

function parseGenericPair(practice: PdfDocument, keys: PdfDocument, filename: string): PdfImportResult {
  const sourceBlocks = genericQuestionBlocks(practice);
  const keyBlocks = new Map(genericQuestionBlocks(keys).map(block => [block.number, block]));
  const compactAnswers = genericAnswerMap(keys);
  const questions: ImportedQuestion[] = [];
  let skipped = 0;
  for (const block of sourceBlocks) {
    const correct = genericCorrectOption(block, keyBlocks.get(block.number), compactAnswers.get(String(Number(block.number))));
    if (!correct) { skipped++; continue; }
    questions.push({ type: "test", prompt: block.prompt, correctAnswer: correct.text, options: block.options.map(option => option.text), acceptedAnswers: [], points: 1 });
  }
  if (!questions.length) throw new Error("Не удалось надёжно сопоставить вопросы и ответы. Проверьте, что в первом PDF есть нумерованные вопросы с вариантами, а во втором — ключи или выделенные ответы.");
  const warnings = skipped ? [`${skipped} вопросов пропущено: для них не найден однозначный ключ.`] : [];
  return { title: genericTitle(filename), format: "УНИВЕРСАЛЬНЫЙ PDF", questions, summary: `${questions.length} вопросов распознано`, warnings };
}

function sanitizeResult(result: PdfImportResult): PdfImportResult {
  let removedDuplicates = 0;
  const questions = result.questions.map(question => {
    if (question.type !== "test") return question;
    const seen = new Set<string>();
    const options = question.options.filter(option => {
      const key = comparable(option);
      if (!key || seen.has(key)) { removedDuplicates++; return false; }
      seen.add(key); return true;
    });
    const correctAnswer = options.find(option => comparable(option) === comparable(question.correctAnswer)) ?? question.correctAnswer;
    return { ...question, options, correctAnswer };
  }).filter(question => question.type === "text" || (question.options.length >= 2 && question.options.some(option => comparable(option) === comparable(question.correctAnswer))));
  const warnings = [...(result.warnings ?? [])];
  if (removedDuplicates) warnings.push(`${removedDuplicates} повторяющихся вариантов удалено автоматически.`);
  if (!questions.length) throw new Error("После проверки распознанных данных не осталось корректных вопросов.");
  return { ...result, questions, warnings };
}

export async function importPdfPair(practiceFile: File, keysFile: File): Promise<PdfImportResult> {
  if (!practiceFile.name.toLowerCase().endsWith(".pdf") || !keysFile.name.toLowerCase().endsWith(".pdf")) throw new Error("Выберите два файла в формате PDF.");
  if (practiceFile.size > 15 * 1024 * 1024 || keysFile.size > 15 * 1024 * 1024) throw new Error("Размер каждого PDF не должен превышать 15 МБ.");
  const [practice, keys] = await Promise.all([readPdf(practiceFile), readPdf(keysFile)]);
  if (comparable(practice.text).length < 40 || comparable(keys.text).length < 10) throw new Error("В PDF не найден текстовый слой. Для отсканированных страниц сначала выполните OCR (распознавание текста), затем загрузите файлы снова.");
  const text = `${practice.text}\n${keys.text}`.toUpperCase();
  try {
    if (text.includes("ARTICLES WITH NAMES")) return sanitizeResult(parseArticles(practice, keys));
    if (text.includes("A1-A4 REVISION") || text.includes("А1-А4 REVISION")) return sanitizeResult(parseA1A4(keys));
    if (text.includes("QUESTIONS - PRACTICE") || text.includes("QUESTIONS - KEYS")) return sanitizeResult(parseQuestions(practice, keys));
  } catch {
    const generic = parseGenericPair(practice, keys, practiceFile.name);
    generic.warnings = ["Специализированный разбор шаблона не завершился, поэтому применён универсальный режим.", ...(generic.warnings ?? [])];
    return sanitizeResult(generic);
  }
  return sanitizeResult(parseGenericPair(practice, keys, practiceFile.name));
}
