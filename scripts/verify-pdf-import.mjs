import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { __importPdfPairFromLinesForTest } from "../lib/pdf-import.ts";

const clean = value => value.replace(/\s+/g, " ").trim();

async function extractLines(filename) {
  const data = new Uint8Array(await readFile(filename));
  const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true });
  const pdf = await loadingTask.promise;
  const lines = [];
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        await page.getOperatorList();
        const buckets = [];
        for (const raw of content.items) {
          if (!("str" in raw) || !raw.str.trim()) continue;
          const y = raw.transform[5];
          let bucket = buckets.find(candidate => Math.abs(candidate.y - y) < 2.2);
          if (!bucket) { bucket = { y, runs: [] }; buckets.push(bucket); }
          let fontName = raw.fontName;
          try {
            const font = page.commonObjs.get(raw.fontName);
            fontName += ` ${font?.name ?? ""} ${font?.fallbackName ?? ""}`;
          } catch { /* Font metadata is optional. */ }
          bucket.runs.push({ text: raw.str, x: raw.transform[4], width: raw.width, bold: /bold|semibold|demi/i.test(fontName) });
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
            if (run.bold) boldText += `${boldText ? " " : ""}${run.text}`;
            previousEnd = run.x + run.width;
          }
          lines.push({ text: clean(text), boldText: clean(boldText), page: pageNumber, y: bucket.y, runs });
        }
      } finally {
        page.cleanup();
      }
    }
    return lines;
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
}

const files = process.argv.slice(2);
if (!files.length || files.length % 2) {
  console.error("Usage: node --experimental-strip-types scripts/verify-pdf-import.mjs practice.pdf keys.pdf [...]");
  process.exitCode = 2;
} else {
  for (let index = 0; index < files.length; index += 2) {
    const [practice, keys] = files.slice(index, index + 2);
    try {
      const [practiceLines, keyLines] = await Promise.all([extractLines(practice), extractLines(keys)]);
      if (process.env.PDF_VERIFY_LINES) {
        const serialize = lines => lines.map(({ text, boldText, page, y }) => ({ text, boldText, page, y: Math.round(y) }));
        console.error(JSON.stringify({ practiceLines: serialize(practiceLines), keyLines: serialize(keyLines) }, null, 2));
      }
      if (process.env.PDF_VERIFY_CARDS) {
        let card = 0;
        const ids = [];
        for (const line of practiceLines) {
          const cardMatch = line.text.match(/^\s*CARD\s+(\d+)/i);
          if (cardMatch) card = Number(cardMatch[1]);
          const itemMatch = line.text.match(/^\s*(\d+)\.\s+/);
          if (itemMatch) ids.push(`${card}:${Number(itemMatch[1])}`);
        }
        console.error(JSON.stringify({ rawCardIds: ids }, null, 2));
      }
      if (process.env.PDF_VERIFY_DUMP) {
        const wanted = new Set(process.env.PDF_VERIFY_DUMP.split(",").map(Number));
        const collect = lines => {
          const blocks = [];
          for (const line of lines) {
            const match = line.text.match(/^\s*(\d+)\.\s+/);
            if (match) blocks.push({ number: Number(match[1]), text: line.text, boldText: line.boldText });
            else if (blocks.length) { blocks.at(-1).text += ` ${line.text}`; blocks.at(-1).boldText += ` ${line.boldText}`; }
          }
          return blocks.filter(block => wanted.has(block.number));
        };
        console.error(JSON.stringify({ practiceBlocks: collect(practiceLines), keyBlocks: collect(keyLines) }, null, 2));
      }
      if (process.env.PDF_VERIFY_EXAM) {
        const labelled = lines => lines.filter(line => /^\s*[AАBВ]\s*\d{1,2}\s*\./i.test(line.text)).map(line => ({ text: line.text, boldText: line.boldText }));
        const blocks = lines => {
          const result = [];
          for (const line of lines) {
            const match = line.text.match(/^\s*([AАBВ])\s*(\d{1,2})\s*\.\s*(.*)/i);
            if (match) result.push({ label: `${match[1]}${match[2]}`, text: match[3], boldText: line.boldText });
            else if (result.length) { result.at(-1).text += ` ${line.text}`; result.at(-1).boldText += ` ${line.boldText}`; }
          }
          return result;
        };
        console.error(JSON.stringify({ practiceLabels: labelled(practiceLines), keyLabels: labelled(keyLines), keySelected: blocks(keyLines).filter(block => /^(?:A15|A16|A17|A18|B1|B7|B8)$/i.test(block.label)) }, null, 2));
      }
      if (process.env.PDF_VERIFY_USE) {
        console.error(JSON.stringify(keyLines.filter(line => /^\s*[1-5]\s+(?!\.)/.test(line.text)).map(line => ({ text: line.text, boldText: line.boldText, runs: line.runs.map(run => ({ text: run.text, x: Math.round(run.x), width: Math.round(run.width), bold: run.bold })) })), null, 2));
      }
      const result = __importPdfPairFromLinesForTest(practiceLines, keyLines, path.basename(practice));
      const samples = process.env.PDF_VERIFY_VERBOSE
        ? result.questions.map(question => ({ answer: question.correctAnswer, prompt: question.prompt.slice(0, 140) }))
        : result.questions.slice(0, 2).map(question => ({ answer: question.correctAnswer, prompt: question.prompt.slice(0, 90) }));
      console.log(JSON.stringify({ practice: path.basename(practice), format: result.format, count: result.questions.length, summary: result.summary, warnings: result.warnings, samples }, null, 2));
    } catch (error) {
      console.error(JSON.stringify({ practice: path.basename(practice), error: error instanceof Error ? error.message : String(error) }, null, 2));
      process.exitCode = 1;
    }
  }
}
