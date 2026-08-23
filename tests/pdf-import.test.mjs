import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { __importPdfPairFromLinesForTest } from "../lib/pdf-import.ts";

const marked = (text, boldText = "") => ({ text, boldText });

function buildPrepositionsFixture() {
  const practiceSections = [];
  const keySections = [];

  practiceSections.push([
    "1. Choose the best option.",
    ...Array.from({ length: 25 }, (_, index) => {
      const number = index + 1;
      if (number === 14) return "14. Synthetic case chooses from/on one route and stays in/at danger.";
      return `${number}. Synthetic subject ${number} chooses wrong${number}/right${number} today.`;
    }),
  ]);
  keySections.push([
    "1. Choose the best option.",
    ...Array.from({ length: 25 }, (_, index) => {
      const number = index + 1;
      if (number === 14) {
        return marked("14. Synthetic case chooses from/on one route and stays in/at danger.", "on at");
      }
      return marked(
        `${number}. Synthetic subject ${number} chooses wrong${number}/right${number} today.`,
        `right${number}`,
      );
    }),
  ]);

  const insertPractice = ["2. B1-B3. Insert the right prepositions."];
  const insertKeys = ["2. B1-B3. Insert the right prepositions."];
  for (let card = 1; card <= 19; card++) {
    insertPractice.push(`CARD ${card}`);
    insertKeys.push(`CARD ${card}`);
    for (let item = 1; item <= 3; item++) {
      const ordinal = (card - 1) * 3 + item;
      insertPractice.push(`${item}. Synthetic item ${ordinal} stays ... its context.`);
      insertKeys.push(`${item}. Synthetic item ${ordinal} stays prep${ordinal} its context.`);
    }
  }
  practiceSections.push(insertPractice);
  keySections.push(insertKeys);

  const commonPractice = ["3. B7-B8. Find the common word."];
  const commonKeys = ["3. B7-B8. Find the common word."];
  for (let pair = 1; pair <= 8; pair++) {
    const first = pair * 2 - 1;
    const second = pair * 2;
    commonPractice.push(`${first}. First synthetic phrase ${pair} needs ... here.`);
    commonPractice.push(`${second}. Second synthetic phrase ${pair} needs ... here.`);
    commonKeys.push(`${first}. First synthetic phrase ${pair} needs shared${pair} here.`);
    commonKeys.push(`${second}. Second synthetic phrase ${pair} needs shared${pair} here.`);
  }
  practiceSections.push(commonPractice);
  keySections.push(commonKeys);

  practiceSections.push([
    "4. B19-B22. Word building",
    ...Array.from({ length: 16 }, (_, index) => {
      const number = index + 1;
      return `${number}. A synthetic ................ (ROOT${number}) appears here.`;
    }),
  ]);
  keySections.push([
    "4. B19-B22. Word building",
    ...Array.from({ length: 16 }, (_, index) => {
      const number = index + 1;
      return marked(`${number}. A synthetic formed${number} (ROOT${number}) appears here.`, `formed${number}`);
    }),
  ]);

  const usePractice = ["5. A9-A12 Use of English"];
  const useKeys = ["5. A9-A12 Use of English"];
  for (let passage = 1; passage <= 4; passage++) {
    const prompt = `${passage}. Synthetic passage ${passage} contains 1. ... then 2. ... followed by 3. ... and finally 4. ....`;
    usePractice.push(prompt);
    useKeys.push(prompt);
    for (let blank = 1; blank <= 4; blank++) {
      const options = Array.from({ length: 5 }, (_, option) => option === 2
        ? `right-${passage}-${blank}`
        : `wrong-${passage}-${blank}-${option + 1}`);
      const text = `${blank} ${options.join(" ")}`;
      usePractice.push(text);
      useKeys.push(marked(text, `right-${passage}-${blank}`));
    }
  }
  practiceSections.push(usePractice);
  keySections.push(useKeys);

  return {
    practiceSections,
    keySections,
    practice: ["PREPOSITIONS DE", ...practiceSections.flat()],
    keys: ["PREPOSITIONS DE - KEYS", ...keySections.flat()],
  };
}

function sectionQuestions(result, section) {
  return result.questions.filter(question => question.prompt.startsWith(`Раздел ${section} ·`));
}

test("parses all five PREPOSITIONS DE sections into the expected 122 questions", () => {
  const fixture = buildPrepositionsFixture();
  const result = __importPdfPairFromLinesForTest(fixture.practice, fixture.keys, "PREPOSITIONS DE.pdf");

  assert.equal(result.format, "PREPOSITIONS DE");
  assert.equal(result.questions.length, 25 + 57 + 8 + 16 + 16);
  assert.equal(sectionQuestions(result, 1).length, 25);
  assert.equal(sectionQuestions(result, 2).length, 57);
  assert.equal(sectionQuestions(result, 3).length, 8);
  assert.equal(sectionQuestions(result, 4).length, 16);
  assert.equal(sectionQuestions(result, 5).length, 16);

  for (const expected of ["right13", "prep42", "shared5", "formed8", "right-2-3"]) {
    assert.ok(result.questions.some(question => question.correctAnswer === expected), `missing representative answer ${expected}`);
  }
  const twoPairQuestion = result.questions.find(question => question.prompt.includes("Synthetic case chooses"));
  assert.deepEqual(twoPairQuestion?.options, ["from; in", "from; at", "on; in", "on; at"]);
  assert.equal(twoPairQuestion?.correctAnswer, "on; at");
  assert.equal(result.warnings?.length ?? 0, 0);
});

test("fails closed when a recognized PREPOSITIONS DE pair is missing a section", () => {
  const fixture = buildPrepositionsFixture();
  const keysWithoutWordBuilding = [
    "PREPOSITIONS DE - KEYS",
    ...fixture.keySections.filter((_, index) => index !== 3).flat(),
  ];

  assert.throws(
    () => __importPdfPairFromLinesForTest(fixture.practice, keysWithoutWordBuilding, "PREPOSITIONS DE.pdf"),
    /PREPOSITIONS|раздел|Word building/i,
  );
});

test("keeps PREPOSITIONS DE rows for manual review when a section has no marked answers", () => {
  const fixture = buildPrepositionsFixture();
  const keysWithoutUseOfEnglishMarks = fixture.keys.map(line => {
    if (typeof line === "string" || !/^\s*[1-4]\s+wrong-/.test(line.text)) return line;
    return line.text;
  });

  const result = __importPdfPairFromLinesForTest(fixture.practice, keysWithoutUseOfEnglishMarks, "PREPOSITIONS DE.pdf");

  assert.equal(result.questions.length, 122);
  assert.equal(sectionQuestions(result, 5).length, 16);
  assert.equal(sectionQuestions(result, 5).filter(question => question.needsReview && !question.correctAnswer).length, 16);
  assert.match((result.warnings ?? []).join(" "), /16.*ручн/i);
});

test("keeps an unmatched PREPOSITIONS DE item for review without corrupting other sections", () => {
  const fixture = buildPrepositionsFixture();
  const keys = fixture.keys.filter(line => {
    const text = typeof line === "string" ? line : line.text;
    return !text.startsWith("25. Synthetic subject 25 ");
  });
  const result = __importPdfPairFromLinesForTest(fixture.practice, keys, "PREPOSITIONS DE.pdf");

  assert.equal(result.questions.length, 122);
  assert.equal(sectionQuestions(result, 1).length, 25);
  assert.equal(sectionQuestions(result, 1).filter(question => question.needsReview && !question.correctAnswer).length, 1);
  assert.match((result.warnings ?? []).join(" "), /1.*ручн/i);
  assert.ok(result.questions.some(question => question.correctAnswer === "right-2-3"));
});

function articlesFixture() {
  return {
    practice: [
      "ARTICLES WITH NAMES - REVISION",
      ...Array.from({ length: 10 }, (_, index) => `${index + 1}. Synthetic ... sample ${index + 1}.`),
    ],
    keys: [
      "ARTICLES WITH NAMES - KEYS",
      ...Array.from({ length: 10 }, (_, index) => `${index + 1}. Synthetic the sample ${index + 1}.`),
    ],
  };
}

function a1A4Fixture() {
  const optionLines = ["A1", "A2", "A3", "A4"].map((label, index) => marked(
    `${label}: 1) first-${index + 1} 2) second-${index + 1}`,
    `2) second-${index + 1}`,
  ));
  return {
    practice: ["A1-A4 REVISION synthetic practice document with a text layer"],
    keys: ["A1-A4 REVISION", "1. A fully synthetic passage for routing.", ...optionLines],
  };
}

function questionsFixture() {
  const practice = ["QUESTIONS - PRACTICE"];
  const keys = ["QUESTIONS - KEYS"];

  practice.push("1. Tag questions");
  keys.push("1. Tag questions");
  for (let number = 1; number <= 10; number++) {
    practice.push(`${number}. Synthetic statement ${number}.`, "1) first tag 2) second tag");
    keys.push(`${number}. Synthetic statement ${number}.`, marked("1) first tag 2) second tag", "2) second tag"));
  }

  practice.push("2. Echo questions");
  keys.push("2. Echo questions");
  for (let number = 1; number <= 5; number++) {
    practice.push(`A: Synthetic echo ${number}?`, "B: ...");
    keys.push(`A: Synthetic echo ${number}?`, `B: Echo answer ${number}`);
  }

  practice.push("3. Read the sentences");
  keys.push("3. Read the sentences");
  for (let number = 1; number <= 5; number++) {
    practice.push(`${number}. Correct synthetic sentence ${number}.`);
    keys.push(`${number}. Correct synthetic sentence ${number}. OK`);
  }

  practice.push("4. A7-A8");
  keys.push("4. A7-A8");
  for (let number = 1; number <= 5; number++) {
    practice.push(`${number}. Fragment one (1) fragment two (2).`);
    keys.push(marked(`${number}. Fragment one (1) fragment two (2).`, "(2)"));
  }

  practice.push("5. Read the sentences");
  keys.push("5. Read the sentences");
  for (let number = 1; number <= 5; number++) {
    practice.push(`${number}. Another correct synthetic sentence ${number}.`);
    keys.push(`${number}. Another correct synthetic sentence ${number}. OK`);
  }

  practice.push("6. B4-B6");
  keys.push("6. B4-B6");
  for (let number = 1; number <= 10; number++) {
    practice.push(`${number}. Fill ... here in sentence ${number}.`);
    keys.push(marked(`${number}. Fill answer${number} here in sentence ${number}.`, `answer${number}`));
  }
  return { practice, keys };
}

test("keeps every existing specialized and generic PDF route reachable", () => {
  const articles = articlesFixture();
  assert.equal(__importPdfPairFromLinesForTest(articles.practice, articles.keys, "articles.pdf").format, "ARTICLES");

  const a1a4 = a1A4Fixture();
  assert.equal(__importPdfPairFromLinesForTest(a1a4.practice, a1a4.keys, "a1-a4.pdf").format, "A1-A4");

  const questions = questionsFixture();
  assert.equal(__importPdfPairFromLinesForTest(questions.practice, questions.keys, "questions.pdf").format, "QUESTIONS");

  const generic = __importPdfPairFromLinesForTest(
    ["1. Pick one synthetic token. A) Alpha B) Beta"],
    ["1 A"],
    "other-template.pdf",
  );
  assert.equal(generic.format, "УНИВЕРСАЛЬНЫЙ PDF");
  assert.equal(generic.questions[0].correctAnswer, "Alpha");
});

test("keeps unanswered questions in legacy specialized PDF routes", () => {
  const articles = articlesFixture();
  articles.keys[1] = "1. Synthetic ... sample 1.";
  const articlesResult = __importPdfPairFromLinesForTest(articles.practice, articles.keys, "articles.pdf");
  assert.equal(articlesResult.questions.length, 10);
  assert.equal(articlesResult.questions[0].needsReview, true);

  const a1a4 = a1A4Fixture();
  a1a4.keys[3] = "A2: 1) first-2 2) second-2";
  const a1a4Result = __importPdfPairFromLinesForTest(a1a4.practice, a1a4.keys, "a1-a4.pdf");
  assert.equal(a1a4Result.questions.length, 4);
  assert.equal(a1a4Result.questions[1].needsReview, true);

  const questions = questionsFixture();
  const missingIndex = questions.keys.findIndex(entry => typeof entry !== "string" && entry.boldText === "2) second tag");
  questions.keys[missingIndex] = questions.keys[missingIndex].text;
  const questionsResult = __importPdfPairFromLinesForTest(questions.practice, questions.keys, "questions.pdf");
  assert.ok(questionsResult.questions.some(question => question.needsReview && !question.correctAnswer));
  assert.match((questionsResult.warnings ?? []).join(" "), /ручн/i);
});

test("bulk-inserts imported questions within the Cloudflare Workers Free D1 query limit", async () => {
  const [assignmentSource, submitSource] = await Promise.all([
    readFile(new URL("../app/api/assignments/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/public/assignments/[token]/submit/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(assignmentSource, /INSERT INTO questions[\s\S]*FROM json_each\(\?\)/);
  assert.doesNotMatch(assignmentSource, /cleaned\.map\([^)]*=>\s*d1\.prepare\(["'`]INSERT INTO questions/);
  assert.match(submitSource, /INSERT INTO answers[\s\S]*FROM json_each\(\?\)/);
  assert.doesNotMatch(submitSource, /graded\.map\([^)]*=>\s*d1\.prepare\(["'`]INSERT INTO answers/);
});
