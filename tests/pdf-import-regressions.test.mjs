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

test("keeps a REVISION question for manual review when its key is not marked", () => {
  const practice = [
    "REVISION CARDS (A5-A6)",
    "CARD 1",
    "1. First prompt 1) wrong 2) right",
    "2. Second prompt 1) alpha 2) beta",
  ];
  const keys = [
    "REVISION CARDS (A5-A6) - KEYS",
    "CARD 1",
    line("1. First prompt 1) wrong 2) right", { boldText: "2) right" }),
    "2. Second prompt 1) alpha 2) beta",
  ];

  const result = __importPdfPairFromLinesForTest(practice, keys, "A5-A6 REVISION CARDS.pdf");

  assert.equal(result.format, "REVISION CARDS");
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "right");
  assert.equal(result.questions[1].correctAnswer, "");
  assert.equal(result.questions[1].needsReview, true);
  assert.match((result.warnings ?? []).join(" "), /ручн/i);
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

test("keeps a clear dotted question when its key is still blank", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "THE WEATHER/ THE ENVIRONMENT. PREPOSITIONS",
      "1. Be careful ... the sun.",
      "2. What does WHO stand ...?",
    ],
    [
      "THE WEATHER/ THE ENVIRONMENT. PREPOSITIONS - KEYS",
      "1. Be careful in the sun.",
      "2. What does WHO stand ...?",
    ],
    "weather-prepositions.pdf",
  );

  assert.equal(result.format, "WEATHER PREPOSITIONS");
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "in");
  assert.equal(result.questions[1].correctAnswer, "");
  assert.equal(result.questions[1].needsReview, true);
});

test("keeps a B7-B8 common-word question for review when its answers disagree", () => {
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
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "off");
  assert.equal(result.questions[1].correctAnswer, "");
  assert.equal(result.questions[1].needsReview, true);
  assert.match((result.warnings ?? []).join(" "), /1 общ.*2/i);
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

test("keeps a complete three-column revision route when PDF splits its headings", () => {
  const splitHeader = () => [
    line("PREPOSITIONS", { y: 500, runs: [run("PREPOSITIONS", 0)] }),
    line("ARTICLES", { y: 499, runs: [run("ARTICLES", 220)] }),
    line("COLLOCATIONS", { y: 498, runs: [run("COLLOCATIONS", 440)] }),
  ];
  const practice = ["CARD 8", ...splitHeader(), threeColumnRow(["wait ... noon", "it is ... shame", "make ... choice"], { number: "1." })];
  const keys = ["CARD 8", ...splitHeader(), threeColumnRow(["wait until noon", "it is a shame", "make a choice"], { bold: true, number: "1." })];

  const result = __importPdfPairFromLinesForTest(practice, keys, "neutral-cards.pdf");

  assert.equal(result.format, "REVISION 3-COLUMN");
  assert.equal(result.questions.length, 3);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["until", "a", "a"]);
  assert.equal(result.questions.some(question => question.needsReview), false);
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

test("keeps an ambiguous A7-A8 key for manual choice instead of guessing a fragment", () => {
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
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "2");
  assert.equal(result.questions[1].correctAnswer, "");
  assert.equal(result.questions[1].needsReview, true);
  assert.match((result.warnings ?? []).join(" "), /1 ответ.*ручн.*1:2/i);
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

  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "");
  assert.equal(result.questions[0].needsReview, true);
  assert.equal(result.questions[1].correctAnswer, "2");
  assert.match(result.questions[1].prompt, /The guide/);
  assert.match((result.warnings ?? []).join(" "), /1 ответ.*ручн.*1:1/i);
  assert.doesNotMatch((result.warnings ?? []).join(" "), /1:2/);
});

test("recognizes an A7-A8 mixed-practice sheet without CARD headings", () => {
  const first = "1. She (1) has went (2) home (3) before noon (4) today (5).";
  const second = "2. They (1) is waiting (2) outside (3) near us (4) now (5).";
  const result = __importPdfPairFromLinesForTest(
    ["A7-A8 – MIXED PRACTICE", first, second],
    [
      "A7-A8 – MIXED PRACTICE - KEYS",
      line(first, {
        boldText: "has went (2)",
        runs: [run("1. She (1) ", 0), run("has went (2)", 70, { bold: true }), run(" home (3) before noon (4) today (5).", 140)],
      }),
      second,
    ],
    "A7-A8 MIXED PRACTICE.pdf",
  );

  assert.equal(result.format, "A7-A8 REVISION");
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "2");
  assert.equal(result.questions[1].correctAnswer, "");
  assert.equal(result.questions[1].needsReview, true);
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

test("does not append a universal duplicate for an inline choice with a repeated option", () => {
  const sentence = "6. This supermarket offers a wide/broad/long/long variety of international foods.";
  const result = __importPdfPairFromLinesForTest(
    ["THE WEATHER/ THE ENVIRONMENT - ADJECTIVES", sentence],
    ["THE WEATHER/ THE ENVIRONMENT - ADJECTIVES - KEYS", line(sentence, { boldText: "wide" })],
    "weather-adjectives.pdf",
  );

  assert.equal(result.format, "WEATHER ADJECTIVES");
  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "wide");
  assert.equal(result.questions[0].needsReview, undefined);
});

test("keeps a clear WEATHER slash question when its key is not marked", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES",
      "1. It was rainy / sunny all day.",
      "2. The wind was strong / weak.",
    ],
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES - KEYS",
      line("1. It was rainy / sunny all day.", { boldText: "rainy" }),
      "2. The wind was strong / weak.",
    ],
    "weather-adjectives.pdf",
  );

  assert.equal(result.format, "WEATHER ADJECTIVES");
  assert.equal(result.questions.length, 2);
  assert.equal(result.questions[0].correctAnswer, "rainy");
  assert.deepEqual(result.questions[1].options, ["strong", "weak"]);
  assert.equal(result.questions[1].correctAnswer, "");
  assert.equal(result.questions[1].needsReview, true);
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

test("universal parser does not turn differently wrapped key continuations into appended answers", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "NEUTRAL MIXED PRACTICE",
      "Researchers documented plastic debris across the North",
      "Pacific.",
      "At the exhibition, each visitor arrived with",
      "their own notes.",
      "The committee agreed that safety must remain o",
      "ur first priority.",
      "Was the final meeting useful?",
    ],
    [
      "NEUTRAL MIXED KEYS",
      "Researchers documented plastic debris across the North Pacific.",
      "At the exhibition, each visitor arrived with their",
      "own notes.",
      "The committee agreed that safety must remain our",
      "first priority.",
      "Was the final meeting useful? Absolutely.",
    ],
    "neutral-mixed-card.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].prompt, "Was the final meeting useful?");
  assert.equal(result.questions[0].correctAnswer, "Absolutely.");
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

test("does not start a new cloze passage from a wrapped line with later blanks", () => {
  const optionRow = (number, values, correct = -1) => line(`${number} ${values.join(" ")}`, {
    runs: [run(String(number), 0), ...values.map((value, index) => run(value, 50 + index * 120, { bold: index === correct }))],
    boldText: correct >= 0 ? values[correct] : "",
  });
  const rows = [
    optionRow(1, ["keen", "fond", "ready", "aware", "used"]),
    optionRow(2, ["spend", "pass", "use", "take", "give"]),
    optionRow(3, ["take", "make", "have", "keep", "hold"]),
    optionRow(4, ["fact", "case", "time", "view", "end"]),
  ];
  const keyRows = rows.map((row, index) => line(row.text, {
    runs: row.runs.map((item, runIndex) => ({ ...item, bold: runIndex === 1 })),
    boldText: ["keen", "spend", "take", "fact"][index],
  }));
  const practice = [
    "2. Teenagers are 1. … on different activities and 2. … their holidays differently.",
    "3. … their interests seriously. In 4. …, balance matters.",
    ...rows,
    "3. The exhibition 1. … place yesterday.",
    optionRow(1, ["took", "made", "held", "got", "set"]),
  ];
  const keys = [
    "2. Teenagers are 1. … on different activities and 2. … their holidays differently.",
    "3. … their interests seriously. In 4. …, balance matters.",
    ...keyRows,
    "3. The exhibition 1. … place yesterday.",
    optionRow(1, ["took", "made", "held", "got", "set"], 0),
  ];
  const result = __importPdfPairFromLinesForTest(practice, keys, "wrapped-cloze.pdf");

  assert.equal(result.questions.length, 5);
  assert.equal(result.questions.filter(question => question.prompt.startsWith("Текст 2")).length, 4);
  assert.equal(result.questions.filter(question => question.prompt.startsWith("Текст 3")).length, 1);
  assert.equal(result.questions.some(question => question.needsReview), false);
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

test("combines multiple recognized WEATHER sections instead of choosing the first route", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES",
      "1. The afternoon was warm/cold.",
      "THE WEATHER/ THE ENVIRONMENT. B7-B8",
      "2. She got ... in the rain. She ... the bus.",
    ],
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES - KEYS",
      line("1. The afternoon was warm/cold.", { boldText: "warm" }),
      "THE WEATHER/ THE ENVIRONMENT. B7-B8 - KEYS",
      line("2. She got caught in the rain. She caught the bus.", { boldText: "caught caught" }),
    ],
    "weather-mixed-sections.pdf",
  );

  assert.equal(result.format, "КОМБИНИРОВАННЫЙ PDF");
  assert.ok(result.questions.some(question => question.correctAnswer === "warm"));
  assert.ok(result.questions.some(question => question.correctAnswer === "caught"));
});

test("combines one recognized section with an unfamiliar generic section", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES",
      "1. The afternoon was warm/cold.",
      "2. Pick a colour. A) red B) blue",
    ],
    [
      "THE WEATHER/ THE ENVIRONMENT - ADJECTIVES - KEYS",
      line("1. The afternoon was warm/cold.", { boldText: "warm" }),
      line("2. Pick a colour. A) red B) blue", { boldText: "B) blue" }),
    ],
    "weather-plus-generic.pdf",
  );

  assert.equal(result.format, "КОМБИНИРОВАННЫЙ PDF");
  assert.ok(result.questions.some(question => question.correctAnswer === "warm"));
  assert.ok(result.questions.some(question => question.correctAnswer === "blue"));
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

test("matches repeated question numbers by context when key blocks are reordered", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "NEUTRAL SHEET",
      "CARD 1",
      "1. Alpha claim. A) Yes B) No",
      "CARD 2",
      "1. Beta claim. A) Yes B) No",
    ],
    [
      "NEUTRAL KEYS",
      "CARD 2",
      line("1. Beta claim. A) Yes B) No", { boldText: "A) Yes" }),
      "CARD 1",
      line("1. Alpha claim. A) Yes B) No", { boldText: "B) No" }),
    ],
    "reordered-cards.pdf",
  );

  const alpha = result.questions.find(question => question.prompt.includes("Alpha claim"));
  const beta = result.questions.find(question => question.prompt.includes("Beta claim"));
  assert.equal(alpha?.correctAnswer, "No");
  assert.equal(beta?.correctAnswer, "Yes");
});

test("splits multi-column rows when PDF emits a standalone number run", () => {
  const multiColumnLine = (left, right, leftBold = "", rightBold = "") => line(
    `1. ${left} 1. ${right}`,
    {
      boldText: [leftBold, rightBold].filter(Boolean).join(" "),
      runs: [
        run("1.", 0),
        run(left, 18, { bold: Boolean(leftBold) }),
        run("1.", 220),
        run(right, 238, { bold: Boolean(rightBold) }),
      ],
    },
  );
  const result = __importPdfPairFromLinesForTest(
    [multiColumnLine("depend ... context", "arrive ... noon")],
    [multiColumnLine("depend on context", "arrive at noon", "on", "at")],
    "columns.pdf",
  );

  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["on", "at"]);
});

test("keeps ordinary and multi-column questions from different rows in one PDF", () => {
  const columns = (left, right, leftBold = "", rightBold = "") => line(
    `2. ${left} 3. ${right}`,
    {
      y: 100,
      boldText: [leftBold, rightBold].filter(Boolean).join(" "),
      runs: [
        run("2.", 0),
        run(left, 18, { bold: Boolean(leftBold) }),
        run("3.", 220),
        run(right, 238, { bold: Boolean(rightBold) }),
      ],
    },
  );
  const result = __importPdfPairFromLinesForTest(
    [line("1. wait ... the gate", { y: 200 }), columns("depend ... context", "arrive ... noon")],
    [line("1. wait at the gate", { y: 200, boldText: "at" }), columns("depend on context", "arrive at noon", "on", "at")],
    "mixed-layout.pdf",
  );

  assert.equal(result.questions.length, 3);
  assert.deepEqual(result.questions.map(question => question.correctAnswer).sort(), ["at", "at", "on"]);
});

test("keeps a small appended-answer section beside another question format", () => {
  const result = __importPdfPairFromLinesForTest(
    ["Close the door.", "1. Pick a colour. A) red B) blue"],
    ["Close the door. now", line("1. Pick a colour. A) red B) blue", { boldText: "B) blue" })],
    "small-mixed-table.pdf",
  );

  assert.equal(result.questions.length, 2);
  assert.ok(result.questions.some(question => question.correctAnswer === "blue"));
  assert.ok(result.questions.some(question => question.correctAnswer === "now"));
});

test("keeps a test-analogue question when its answer is missing", () => {
  const result = __importPdfPairFromLinesForTest(
    ["ТЕСТ-АНАЛОГ РТ", "A1. Choose the token. 1) Alpha 2) Beta"],
    ["ТЕСТ-АНАЛОГ РТ - KEYS", "A1. Choose the token. 1) Alpha 2) Beta"],
    "test-analogue.pdf",
  );

  assert.equal(result.format, "ТЕСТ-АНАЛОГ РТ");
  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "");
  assert.equal(result.questions[0].needsReview, true);
});

test("keeps an unmatched repeated-number question for manual answer instead of borrowing another key", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "NEUTRAL",
      "CARD 1",
      "1. The trainee looked ... the term before class.",
      "CARD 2",
      "1. The trainee looked ... the term after class.",
    ],
    ["KEY", "CARD 2", "1. The trainee looked up the term after class."],
    "repeated-dotted.pdf",
  );

  const before = result.questions.find(question => question.prompt.includes("before class"));
  const after = result.questions.find(question => question.prompt.includes("after class"));
  assert.equal(before?.correctAnswer, "");
  assert.equal(before?.needsReview, true);
  assert.equal(after?.correctAnswer, "up");
});

test("does not trust a unique question number when the option prompt is unrelated", () => {
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "1. Alpha claim. A) Yes B) No"],
    ["KEY", line("1. Entirely unrelated beta claim. A) Yes B) No", { boldText: "A) Yes" })],
    "unrelated-numbered-options.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.match(result.questions[0].prompt, /Alpha claim/);
  assert.equal(result.questions[0].correctAnswer, "");
  assert.equal(result.questions[0].needsReview, true);
});

test("does not trust a unique dotted key when the trailing context differs", () => {
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "1. The trainee looked ... the term before class."],
    ["KEY", "1. The trainee looked up the term after class."],
    "unrelated-numbered-dotted.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.match(result.questions[0].prompt, /before class/);
  assert.equal(result.questions[0].correctAnswer, "");
  assert.equal(result.questions[0].needsReview, true);
});

test("does not accept a locally similar but globally unrelated dotted sentence", () => {
  const cases = [
    ["1. The pilot confidently looked ... the term today.", "1. The trainee nervously looked up the term today."],
    ["1. The trainee before class looked ... carefully.", "1. The trainee after class looked up carefully."],
  ];

  for (const [practice, key] of cases) {
    const result = __importPdfPairFromLinesForTest(["NEUTRAL", practice], ["KEY", key], "similar-but-unrelated.pdf");
    assert.equal(result.questions.length, 1);
    assert.equal(result.questions[0].correctAnswer, "");
    assert.equal(result.questions[0].needsReview, true);
  }
});

test("never converts an unfilled key blank into an implicit X answer", () => {
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "1. She sat ... the room.", "2. He waited ... the gate."],
    ["KEY", "1. She sat ... the room.", "2. He waited at the gate."],
    "blank-key.pdf",
  );

  const first = result.questions.find(question => question.prompt.includes("She sat"));
  assert.equal(first?.correctAnswer, "");
  assert.equal(first?.needsReview, true);
  assert.equal(result.questions.some(question => question.correctAnswer === "X"), false);
  assert.ok(result.questions.some(question => question.correctAnswer === "at"));
});

test("keeps slash-delimited dotted answers separate", () => {
  const result = __importPdfPairFromLinesForTest(
    ["2. turn … / … TV", "3. dream …/…"],
    ["2. turn on/off TV", "3. dream about/of"],
    "two-blanks.pdf",
  );

  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["on", "off", "about", "of"]);
});

test("does not treat a fully bold decorative line as the answer", () => {
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "1. The title line is decorative and contains no task.", "2. She waited ... the gate."],
    ["KEY", line("1. The title line is decorative and contains no task.", { boldText: "1. The title line is decorative and contains no task." }), "2. She waited at the gate."],
    "decorative-bold.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "at");
});

test("combines independent parsing strategies in one mixed PDF", () => {
  const optionRow = (number, values, correct = -1) => line(`${number} ${values.join(" ")}`, {
    runs: [run(String(number), 0), ...values.map((value, index) => run(value, 50 + index * 120, { bold: index === correct }))],
    boldText: correct >= 0 ? values[correct] : "",
  });
  const values = ["grow", "grew", "grown", "growing", "grows"];
  const result = __importPdfPairFromLinesForTest(
    ["MIXED WORKSHEET", "1. She waited ... the gate.", "2. Learners 1. … steadily with feedback.", optionRow(1, values)],
    ["MIXED KEYS", "1. She waited at the gate.", "2. Learners 1. … steadily with feedback.", optionRow(1, values, 0)],
    "mixed-strategies.pdf",
  );

  assert.ok(result.questions.some(question => question.correctAnswer === "at"));
  assert.ok(result.questions.some(question => question.correctAnswer === "grow"));
});

test("does not read ordinary prose as a compact answer table", () => {
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "2. Pick a colour. A) Red B) Blue"],
    ["Room 2 B is closed today."],
    "prose-is-not-a-key.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "");
  assert.equal(result.questions[0].needsReview, true);
});

test("preserves punctuation order when a specialized parser selects an option", () => {
  const keys = [
    "A1-A4 REVISION",
    "1. A fully synthetic passage for routing.",
    line("A1: 1) a, - 2) -, a", { boldText: "2) -, a" }),
    line("A2: 1) first 2) second", { boldText: "1) first" }),
    line("A3: 1) first 2) second", { boldText: "1) first" }),
    line("A4: 1) first 2) second", { boldText: "1) first" }),
  ];
  const result = __importPdfPairFromLinesForTest(["A1-A4 REVISION practice document"], keys, "punctuation.pdf");

  assert.equal(result.format, "A1-A4");
  assert.equal(result.questions[0].correctAnswer, "-, a");
});

test("supports common question and option marker variants", () => {
  const result = __importPdfPairFromLinesForTest(
    [
      "NEUTRAL",
      "1) First choice. (A) red (B) blue",
      "№ 2: Second choice. [A] left [B] right",
      "3 - Third choice. A - up B - down",
    ],
    ["KEYS: 1 B 2 A 3 B"],
    "marker-variants.pdf",
  );

  assert.deepEqual(result.questions.map(question => question.correctAnswer), ["blue", "left", "down"]);
});

test("parses a chain of slash-separated choices as one test question", () => {
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "1. I took/grew/brought/gave up the hobby."],
    ["KEY", line("1. I took/grew/brought/gave up the hobby.", { boldText: "grew" })],
    "slash-chain.pdf",
  );

  assert.deepEqual(result.questions[0].options, ["took", "grew", "brought", "gave"]);
  assert.equal(result.questions[0].correctAnswer, "grew");
  assert.match(result.questions[0].prompt, /\[____\] up the hobby/);
});

test("does not turn a long fill-in table with an incidental slash into one question", () => {
  const instruction = "3. Complete the phrases. COME ___ ___ SET ___ SET ____ FILL ___ GROW _____ LET ____ an idea on a trip a form in a village poor/rich and mature a friend a family the team";
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "1. I took/grew/brought/gave up the hobby.", instruction],
    ["KEY", line("1. I took/grew/brought/gave up the hobby.", { boldText: "grew" }), instruction],
    "slash-inside-table.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "grew");
});

test("does not expose an option-table row as a question without its passage", () => {
  const orphanRow = "2. 1) prepared 2) was preparing 3) am preparing 4) have been preparing 5) had prepared";
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", "1. Pick a colour. A) red B) blue", orphanRow],
    ["KEY", line("1. Pick a colour. A) red B) blue", { boldText: "B) blue" }), orphanRow],
    "orphan-option-row.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "blue");
  assert.equal(result.questions.some(question => question.prompt.includes("prepared")), false);
});

test("uses one trailing marked key for every blank in a common-word exercise", () => {
  const source = "1. We were ... stories. The elders ... legends.";
  const result = __importPdfPairFromLinesForTest(
    ["NEUTRAL", source],
    ["KEY", line(`${source} TOLD`, { boldText: "TOLD" })],
    "common-word-trailing-key.pdf",
  );

  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].correctAnswer, "TOLD");
  assert.equal(result.questions[0].needsReview, undefined);
  assert.equal((result.questions[0].prompt.match(/\[____\]/g) ?? []).length, 2);
});
