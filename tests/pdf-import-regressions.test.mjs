import assert from "node:assert/strict";
import test from "node:test";

import { gradeAnswer, normalizeTestOption } from "../lib/grading.ts";
import { __importPdfPairFromLinesForTest } from "../lib/pdf-import.ts";

const line = (text, { boldText = "", runs = [], page = 1, y } = {}) => ({
  text,
  boldText,
  runs,
  page,
  ...(y === undefined ? {} : { y }),
});

const run = (text, x, { bold = false, width = Math.max(text.length * 5, 10) } = {}) => ({
  text,
  x,
  width,
  bold,
});

test("keeps repeated question numbers separate across REVISION cards", () => {
  const practice = [
    "REVISION CARDS (A5-A6)",
    "CARD 1",
    "1. First card chooses 1) first-card-wrong 2) first-card-right",
    "CARD 2",
    "1. Second card chooses 1) second-card-right 2) second-card-wrong",
  ];
  const keys = [
    "REVISION CARDS (A5-A6) - KEYS",
    "CARD 1",
    line("1. First card chooses 1) first-card-wrong 2) first-card-right", { boldText: "2) first-card-right" }),
    "CARD 2",
    line("1. Second card chooses 1) second-card-right 2) second-card-wrong", { boldText: "1) second-card-right" }),
  ];

  const result = __importPdfPairFromLinesForTest(practice, keys, "A5-A6 REVISION CARDS.pdf");

  assert.equal(result.format, "REVISION CARDS");
  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["first-card-right", "second-card-right"]);
  assert.match(result.questions[0].prompt, /Карточка 1/);
  assert.match(result.questions[1].prompt, /Карточка 2/);
  assert.equal(result.warnings?.length ?? 0, 0);
});

test("creates one question per dotted blank in a TRAVELLING pair", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "TRAVELLING. PREPOSITIONS",
      "CARD 1",
      "1. We travelled ... train and arrived ... noon.",
    ],
    [
      "TRAVELLING. PREPOSITIONS - KEYS",
      "CARD 1",
      "1. We travelled by train and arrived at noon.",
    ],
    "TRAVELLING. PREPOSITIONS.pdf",
  );

  assert.equal(result.format, "TRAVELLING PREPOSITIONS");
  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["by", "at"]);
  assert.match(result.questions[0].prompt, /\[____\].*…/);
  assert.match(result.questions[1].prompt, /….*\[____\]/);
});

test("accepts a B7-B8 common word only when both dotted answers agree", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "TRAVELLING. B7-B8",
      "1. We set ... before dawn. The rain set ... again at noon.",
      "2. She looked ... the word. He looked ... the old address.",
    ],
    [
      "TRAVELLING. B7-B8 - KEYS",
      "1. We set off before dawn. The rain set off again at noon.",
      "2. She looked up the word. He looked into the old address.",
    ],
    "TRAVELLING. B7-B8.pdf",
  );

  assert.equal(result.format, "B7-B8 COMMON WORD");
  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "off");
  assert.match((result.warnings ?? []).join(" "), /1 пар.*2/i);
});

function threeColumnRow(values, { bold = false, number = "9 ." } = {}) {
  const columns = values.map(value => `${number} ${value}`);
  return line(columns.join("   "), {
    runs: columns.map((text, index) => run(text, index * 220, { bold })),
  });
}

function threeColumnHeader() {
  return line("PREPOSITIONS   ARTICLES   COLLOCATIONS", {
    runs: [
      run("PREPOSITIONS", 0),
      run("ARTICLES", 220),
      run("COLLOCATIONS", 440),
    ],
  });
}

test("reads all columns when a three-column card prints a space before the dot", () => {
  const practice = [
    threeColumnHeader(),
    "CARD 3",
    threeColumnRow(["travel ... sea", "she is ... doctor", "make ... decision"]),
  ];
  const keys = [
    threeColumnHeader(),
    "CARD 3",
    threeColumnRow(["travel by sea", "she is a doctor", "make a decision"], { bold: true }),
  ];

  const result = __importPdfPairFromLinesForTest(practice, keys, "Revision cards (3+4).pdf");

  assert.equal(result.format, "REVISION 3-COLUMN");
  assert.equal(result.questions.length, 3);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["by", "a", "a"]);
  assert.ok(result.questions.some(question => question.prompt.includes("PREPOSITIONS")));
  assert.ok(result.questions.some(question => question.prompt.includes("ARTICLES")));
  assert.ok(result.questions.some(question => question.prompt.includes("COLLOCATIONS")));
});

test("parses ARTICLES ODD corrections and keeps unchanged sentences as OK", () => {
  const practice = [
    "ARTICLES ODD",
    "SOME SENTENCES CONTAIN A MISTAKE WITH AN ARTICLE",
    "CARD 1",
    "1. We went to the home after class.",
    "2. The sun was already setting.",
  ];
  const keys = [
    "ARTICLES (ODD) - KEYS",
    "SOME SENTENCES CONTAIN A MISTAKE WITH AN ARTICLE",
    "CARD 1",
    line("1. We went to X home after class.", { boldText: "X" }),
    "2. The sun was already setting.",
  ];

  const result = __importPdfPairFromLinesForTest(practice, keys, "ARTICLES ODD - PRACTICE.pdf");

  assert.equal(result.format, "ARTICLES ODD");
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "X");
  assert.ok(result.questions[0].acceptedAnswers.includes("-"));
  assert.equal(result.questions[1].correctAnswer, "OK");
  assert.ok(result.questions[1].acceptedAnswers.includes("ошибки нет"));
});

test("skips an ambiguous A7-A8 key instead of guessing a fragment", () => {
  const first = "1. She (1) has went (2) home (3) before noon (4) today (5).";
  const second = "2. They (1) is waiting (2) outside (3) near us (4) now (5).";
  const practice = ["A7-A8 REVISION", "CARD 1", first, second];
  const keys = [
    "A7-A8 REVISION - KEYS",
    "CARD 1",
    line(first, {
      boldText: "has went",
      runs: [run("1. She (1) ", 0), run("has went", 70, { bold: true }), run(" (2) home (3) before noon (4) today (5).", 120)],
    }),
    line(second, { boldText: "(2) (3)" }),
  ];

  const result = __importPdfPairFromLinesForTest(practice, keys, "A7-A8 REVISION.pdf");

  assert.equal(result.format, "A7-A8 REVISION");
  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "2");
  assert.match((result.warnings ?? []).join(" "), /1 предложен.*1:2/i);
});

test("distinguishes separate bold A7 spans from one split phrase after a repeated word", () => {
  const ambiguous = "1. She (1) has (2) quickly (3) gone (4) home (5) today.";
  const repeatedWord = "2. The guide (1) chose the route (2) before sunset (3) near home (4) today (5).";
  const practice = ["A7-A8 REVISION", "CARD 1", ambiguous, repeatedWord];
  const keys = [
    "A7-A8 REVISION - KEYS",
    "CARD 1",
    line(ambiguous, {
      boldText: "has gone",
      runs: [
        run("1. She (1) ", 0),
        run("has", 60, { bold: true }),
        run(" (2) quickly (3) ", 80),
        run("gone", 170, { bold: true }),
        run(" (4) home (5) today.", 200),
      ],
    }),
    line(repeatedWord, {
      boldText: "the route",
      runs: [
        run("2. The guide (1) chose ", 0),
        run("the", 125, { bold: true }),
        run(" route", 145, { bold: true }),
        run(" (2) before sunset (3) near home (4) today (5).", 180),
      ],
    }),
  ];

  const result = __importPdfPairFromLinesForTest(practice, keys, "A7-A8 REVISION.pdf");

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "2");
  assert.match(result.questions[0].prompt, /The guide/);
  assert.match((result.warnings ?? []).join(" "), /1 предложен.*1:1/i);
  assert.doesNotMatch((result.warnings ?? []).join(" "), /1:2/);
});

test("test grading preserves punctuation and answer order", () => {
  assert.equal(normalizeTestOption(" A, — "), "a, -");
  assert.equal(normalizeTestOption("a, –"), "a, -");
  assert.notEqual(normalizeTestOption("a, -"), normalizeTestOption("-, a"));

  assert.deepEqual(
    gradeAnswer({ type: "test", answer: " A, — ", correctAnswer: "a, -", points: 2 }),
    { status: "correct", score: 2, confidence: 100, feedback: "Ответ совпадает с эталоном." },
  );
  assert.equal(
    gradeAnswer({ type: "test", answer: "-, a", correctAnswer: "a, -", points: 2 }).status,
    "incorrect",
  );
});

test("parses WEATHER ADJECTIVES inline slash options and bold keys", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES",
      "1. Look at those clouds—it's possible/probable/likely/common to rain soon.",
      "2. The heavy/ hard/strong/huge wind blew over our fence.",
    ],
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES - KEYS",
      line("1. Look at those clouds—it's possible/probable/likely/common to rain soon.", { boldText: "likely" }),
      line("2. The heavy/ hard/strong/huge wind blew over our fence.", { boldText: "strong/" }),
    ],
    "THE WEATHER, THE ENVIRONMENT - ADJECTIVES.pdf",
  );

  assert.equal(result.format, "WEATHER ADJECTIVES");
  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions[0].options, ["possible", "probable", "likely", "common"]);
  assert.equal(result.questions[0].correctAnswer, "likely");
  assert.equal(result.questions[1].correctAnswer, "strong");
  assert.match(result.questions[0].prompt, /\[____\]/);
});

test("parses WEATHER ARTICLES and zero-article X answers", () => {
  const result = __importPdfPairFromLinesForTest(
    ["THE WEATHER/ THE ENVIRONMENT. ARTICLES", "1. We should take ... responsibility.", "2. She sat in ... sun."],
    ["THE WEATHER/ THE ENVIRONMENT. ARTICLES - KEYS", line("1. We should take X responsibility.", { boldText: "X" }), line("2. She sat in the sun.", { boldText: "the" })],
    "THE WEATHER, THE ENVIRONMENT - ARTICLES.pdf",
  );

  assert.equal(result.format, "WEATHER ARTICLES");
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["X", "the"]);
  assert.ok(result.questions[0].acceptedAnswers.includes("без артикля"));
});

test("universal parser aligns repeated numbers and handles dotted word-building hints", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "NEUTRAL WORKSHEET",
      "1. We travelled ... train and arrived safely.",
      "2. The ... (CREATE) of the new service took a month.",
      "SECOND SET",
      "1. She waited ... the station until noon.",
    ],
    [
      "NEUTRAL ANSWER SHEET",
      "1. We travelled by train and arrived safely.",
      line("2. The creation of the new service took a month.", { boldText: "creation" }),
      "SECOND SET",
      "1. She waited at the station until noon.",
    ],
    "unfamiliar-material.pdf",
  );

  assert.equal(result.format, "УНИВЕРСАЛЬНЫЙ PDF");
  assert.equal(result.questions.length, 3);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["by", "creation", "at"]);
  assert.match(result.questions[1].prompt, /Образуйте нужную форму/);
});

test("universal parser reads answers appended to unnumbered table rows", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "DIALOGUE PRACTICE",
      "Was the movie scary?",
      "Would you like to open the window?",
    ],
    [
      "DIALOGUE KEYS",
      "Was the movie scary? Not at all.",
      "Would you like to open the window? With pleasure.",
    ],
    "new-table-layout.pdf",
  );

  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["Not at all.", "With pleasure."]);
});

test("universal parser detects word-level spelling corrections in similar unnumbered texts", () => {
  const practice = "A learner practiced every morning because the competetive swimming event required patience discipline courage focus and careful preparation before the important final race.";
  const keys = "A learner practiced every morning because the competitive swimming event required patience discipline courage focus and careful preparation before the important final race.";
  const result = __importPdfPairFromLinesForTest([practice], [keys], "spelling-story.pdf");

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "competitive");
  assert.match(result.questions[0].prompt, /competetive/);
});

test("universal parser uses one bold word as the answer for an odd-word sentence", () => {
  const sentence = "1. She only had one another goal in mind before the weekend.";
  const result = __importPdfPairFromLinesForTest(
    ["ODD WORDS", sentence],
    ["ANSWER SHEET", line(sentence, { boldText: "another" })],
    "odd-words.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "another");
  assert.match(result.questions[0].prompt, /выделенное в ключе/i);
});

test("universal parser treats a numbered line after a prompt as options, not extra questions", () => {
  const optionRow = "1. hundreds 2. hundred 3. hundredth 4. hundreds of 5. hundred of";
  const result = __importPdfPairFromLinesForTest(
    [
      "NEUTRAL PRACTICE",
      "1. The hall welcomed five ______ visitors.",
      optionRow,
      "2. She arrived ______ than expected.",
      "1. early 2. earlier 3. earliest 4. more early 5. the earlier",
    ],
    [
      "NEUTRAL KEYS",
      "1. The hall welcomed five ______ visitors.",
      line(optionRow, { boldText: "hundred" }),
      "2. She arrived ______ than expected.",
      line("1. early 2. earlier 3. earliest 4. more early 5. the earlier", { boldText: "earlier" }),
    ],
    "unknown-numbered-layout.pdf",
  );

  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["hundred", "earlier"]);
  assert.deepEqual(result.questions.map(question => question.options.length), [5, 5]);
});

test("universal parser reads numbered cloze passages with five-column option tables", () => {
  const optionRow = (number, values, correct = -1) => line(`${number} ${values.join(" ")}`, {
    runs: [run(String(number), 0), ...values.map((value, index) => run(value, 50 + index * 120, { bold: index === correct }))],
    boldText: correct >= 0 ? values[correct] : "",
  });
  const practice = [
    "MIXED LANGUAGE PRACTICE",
    "1. Learners 1. … steadily when they 2. … useful feedback.",
    optionRow(1, ["grow", "grew", "grown", "growing", "grows"]),
    optionRow(2, ["receive", "receives", "received", "receiving", "reception"]),
  ];
  const keys = [
    "MIXED LANGUAGE KEYS",
    "1. Learners 1. … steadily when they 2. … useful feedback.",
    optionRow(1, ["grow", "grew", "grown", "growing", "grows"], 0),
    optionRow(2, ["receive", "receives", "received", "receiving", "reception"], 0),
  ];
  const result = __importPdfPairFromLinesForTest(practice, keys, "neutral-cloze.pdf");

  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["grow", "receive"]);
  assert.ok(result.questions.every(question => question.options.length === 5));
  assert.match(result.questions[1].prompt, /пропуск 2/i);
});

test("parses WEATHER B7-B8 common words", () => {
  const result = __importPdfPairFromLinesForTest(
    ["THE WEATHER/ THE ENVIRONMENT. B7-B8", "1. She got ... in the rain. She ... the bus."],
    ["THE WEATHER/ THE ENVIRONMENT. B7-B8 - KEYS", line("1. She got caught in the rain. She caught the bus.", { boldText: "caught caught" })],
    "THE WEATHER, THE ENVIRONMENT - B7-B8.pdf",
  );

  assert.equal(result.format, "B7-B8 COMMON WORD");
  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "caught");
});

test("parses every dotted blank in WEATHER PREPOSITIONS", () => {
  const result = __importPdfPairFromLinesForTest(
    ["THE WEATHER/ THE ENVIRONMENT. PREPOSITIONS", "1. Be careful ... the sun.", "2. What does WHO stand ...? It stands ... World Health Organization."],
    ["THE WEATHER/ THE ENVIRONMENT. PREPOSITIONS - KEYS", line("1. Be careful in the sun.", { boldText: "in" }), line("2. What does WHO stand for? It stands for World Health Organization.", { boldText: "for for" })],
    "THE WEATHER, THE ENVIRONMENT - PREPOSITIONS.pdf",
  );

  assert.equal(result.format, "WEATHER PREPOSITIONS");
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["in", "for", "for"]);
});
