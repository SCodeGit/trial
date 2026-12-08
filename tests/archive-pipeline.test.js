"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  deriveMetadata,
  mergeQuestions,
  parseArchiveQuestions,
  splitPagesIntoChunks
} = require("../scripts/archive-data");
const { processArchive, readArchiveFailures } = require("../scripts/process-archive");

function createRepository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scode-archive-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Archive Test"], { cwd: root });
  execFileSync("git", ["config", "user.email", "archive-test@example.com"], { cwd: root });
  const relativePath = "university of Ghana(UG)/level 100/sem 1/all programs/2020 BIO 101.pdf";
  const pdfPath = path.join(root, ...relativePath.split("/"));
  fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
  fs.writeFileSync(pdfPath, "test PDF placeholder");
  execFileSync("git", ["add", relativePath], { cwd: root });
  execFileSync("git", ["commit", "-m", "Add fixture PDF"], { cwd: root, stdio: "ignore" });
  const pdf = require("../scripts/index-pdfs").trackedPdfs(root)[0];
  const cachePath = require("../scripts/index-pdfs").cacheFile(root, pdf.sha);
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify({
    version: 1,
    sha: pdf.sha,
    indexedAt: "2026-01-01T00:00:00.000Z",
    pageCount: 1,
    pages: [{ page: 1, text: "Question 1: What is photosynthesis?" }]
  }));
  return { root, pdf, relativePath };
}

function answerFetch(question = "Question 1: What is photosynthesis?") {
  return async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          questions: [{
            question,
            answer: "Plants convert light energy into chemical energy.",
            keyPoints: ["Light energy"],
            pages: [1]
          }]
        })
      }
    }]
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

const providers = [{
  name: "Test provider",
  url: "https://provider.example/v1/chat/completions",
  apiKey: "test-key",
  model: "test-model"
}];

test("derives university, level, semester, course, and year from archive paths", () => {
  assert.deepEqual(deriveMetadata(
    "university of Ghana(UG)/level 100/sem 1/all programs/2020 BIO 101.pdf"
  ), {
    university: "university of Ghana(UG)",
    level: "Level 100",
    semester: "Semester 1",
    course: "BIO 101",
    year: "2020"
  });
});

test("splits long OCR pages while retaining their page references", () => {
  const chunks = splitPagesIntoChunks([
    { page: 1, text: "x".repeat(16000) },
    { page: 2, text: "second page" }
  ]);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].pages[0].page, 1);
  assert.equal(chunks[1].pages[0].page, 2);
});

test("validates answer JSON and merges duplicate questions with page references", () => {
  const first = parseArchiveQuestions(JSON.stringify({
    questions: [{
      question: "What is photosynthesis?",
      answer: "Plants use light.",
      keyPoints: [],
      pages: [1]
    }]
  }));
  const second = parseArchiveQuestions(JSON.stringify({
    questions: [{
      question: "What is photosynthesis!",
      answer: "Plants convert light energy.",
      keyPoints: ["Light"],
      pages: [2]
    }]
  }));

  assert.ok(first);
  assert.ok(second);
  assert.deepEqual(mergeQuestions(first, second), [{
    id: "Q1",
    question: "What is photosynthesis?",
    answer: "Plants convert light energy.",
    keyPoints: ["Light"],
    pages: [1, 2]
  }]);
  assert.equal(parseArchiveQuestions("not json"), null);
});

test("persists solved answers and a searchable master index", async () => {
  const { root, pdf } = createRepository();
  try {
    const result = await processArchive(root, {
      providers,
      batchSize: 1,
      maxCalls: 1,
      delay: async () => {},
      fetchImpl: answerFetch()
    });
    const answerPath = path.join(root, "ai-answers", `${pdf.sha}.json`);
    const indexPath = path.join(root, "ai-index", "master-index.json");
    const answer = JSON.parse(fs.readFileSync(answerPath, "utf8"));
    const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));

    assert.equal(result.status, "complete");
    assert.equal(result.providerCalls, 1);
    assert.equal(answer.questions[0].pages[0], 1);
    assert.equal(index.solvedPdfs, 1);
    assert.equal(index.papers[0].answerUrl, `/ai-answers/${pdf.sha}.json`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("resumes a document at the next unsolved chunk after a per-run call limit", async () => {
  const { root, pdf } = createRepository();
  const cachePath = require("../scripts/index-pdfs").cacheFile(root, pdf.sha);
  fs.writeFileSync(cachePath, JSON.stringify({
    version: 1,
    sha: pdf.sha,
    indexedAt: "2026-01-01T00:00:00.000Z",
    pageCount: 2,
    pages: [
      { page: 1, text: "x".repeat(16000) },
      { page: 2, text: "Question 2: Explain cell division." }
    ]
  }));
  try {
    const first = await processArchive(root, {
      providers,
      batchSize: 1,
      maxCalls: 1,
      delay: async () => {},
      fetchImpl: answerFetch("Question 1: What is photosynthesis?")
    });
    const workPath = path.join(root, ".ai-index", "work", `${pdf.sha}.json`);
    assert.equal(first.status, "more_work");
    assert.equal(JSON.parse(fs.readFileSync(workPath, "utf8")).nextChunk, 1);

    const second = await processArchive(root, {
      providers,
      batchSize: 1,
      maxCalls: 1,
      delay: async () => {},
      fetchImpl: answerFetch("Question 2: Explain cell division.")
    });
    const answer = JSON.parse(fs.readFileSync(
      path.join(root, "ai-answers", `${pdf.sha}.json`), "utf8"
    ));
    assert.equal(second.status, "complete");
    assert.equal(answer.questions.length, 2);
    assert.equal(fs.existsSync(workPath), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stops provider calls on quota exhaustion and backs off failed papers", async () => {
  const { root, pdf } = createRepository();
  const twoProviders = [
    ...providers,
    {
      name: "Second test provider",
      url: "https://provider-two.example/v1/chat/completions",
      apiKey: "test-key-two",
      model: "test-model-two"
    }
  ];
  let calls = 0;
  const quotaFetch = async () => {
    calls += 1;
    return new Response("quota", { status: 429 });
  };
  try {
    const first = await processArchive(root, {
      providers: twoProviders,
      batchSize: 1,
      maxCalls: 2,
      delay: async () => {},
      fetchImpl: quotaFetch
    });
    assert.equal(first.status, "quota_limit");
    assert.equal(first.providerCalls, 2);
    assert.equal(first.quotaProviders.length, 2);
    assert.equal(readArchiveFailures(root).get(`${pdf.sha}\0${pdf.path}`).stage, "solve");

    calls = 0;
    const backedOff = await processArchive(root, {
      providers: twoProviders,
      batchSize: 1,
      maxCalls: 2,
      delay: async () => {},
      fetchImpl: quotaFetch
    });
    assert.equal(backedOff.status, "blocked");
    assert.equal(backedOff.scanned, 0);
    assert.equal(calls, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("enforces and resets the persisted UTC-day AI request ceiling", async () => {
  const { root, pdf } = createRepository();
  const cachePath = require("../scripts/index-pdfs").cacheFile(root, pdf.sha);
  fs.writeFileSync(cachePath, JSON.stringify({
    version: 1,
    sha: pdf.sha,
    indexedAt: "2026-01-01T00:00:00.000Z",
    pageCount: 2,
    pages: [
      { page: 1, text: "x".repeat(16000) },
      { page: 2, text: "Question 2: Explain cell division." }
    ]
  }));
  const options = {
    providers,
    batchSize: 1,
    maxCalls: 2,
    dailyCallLimit: 1,
    delay: async () => {},
    fetchImpl: answerFetch()
  };
  try {
    const first = await processArchive(root, {
      ...options,
      now: "2026-05-01T12:00:00.000Z"
    });
    assert.equal(first.status, "daily_limit");
    assert.equal(first.callsToday, 1);
    assert.equal(JSON.parse(fs.readFileSync(
      path.join(root, ".ai-index", "usage.json"), "utf8"
    )).calls, 1);

    const sameDay = await processArchive(root, {
      ...options,
      now: "2026-05-01T18:00:00.000Z"
    });
    assert.equal(sameDay.status, "daily_limit");
    assert.equal(sameDay.providerCalls, 0);

    const nextDay = await processArchive(root, {
      ...options,
      now: "2026-05-02T00:00:00.000Z"
    });
    assert.equal(nextDay.status, "complete");
    assert.equal(nextDay.callsToday, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
