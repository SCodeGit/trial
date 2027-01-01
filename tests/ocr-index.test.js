"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  cacheFile,
  mapWithConcurrency,
  parseGitTree,
  readFailureLog,
  writeCacheManifest,
  writeFailureLog
} = require("../scripts/index-pdfs");

test("parses tracked PDFs and excludes cache paths and non-PDF files", () => {
  const pdfSha = "a".repeat(40);
  const otherSha = "b".repeat(40);
  const output = Buffer.from(
    `100644 blob ${pdfSha}\tUniversity/Program/Paper One.PDF\0` +
    `100644 blob ${otherSha}\t.ai-cache/old.pdf\0` +
    `100644 blob ${otherSha}\tpublic-submissions/awaiting-review/paper.pdf\0` +
    `100644 blob ${otherSha}\tUniversity/Program/photo.jpg\0`
  );

  assert.deepEqual(parseGitTree(output), [{
    path: "University/Program/Paper One.PDF",
    sha: pdfSha,
    mode: "100644"
  }]);
});

test("keys cache files by Git blob SHA", () => {
  const sha = "a".repeat(40);
  assert.equal(cacheFile("repo", sha), path.join("repo", ".ai-cache", `${sha}.json`));
});

test("rejects malformed Git blob SHAs", () => {
  assert.throws(() => cacheFile("repo", "not-a-sha"), /valid Git blob SHA/);
});

test("runs page scans concurrently while retaining document order", async () => {
  let activeScans = 0;
  let maxActiveScans = 0;
  const results = await mapWithConcurrency([1, 2, 3, 4], 2, async (page) => {
    activeScans += 1;
    maxActiveScans = Math.max(maxActiveScans, activeScans);
    await new Promise((resolve) => setTimeout(resolve, page === 1 ? 10 : 1));
    activeScans -= 1;
    return `page-${page}`;
  });

  assert.equal(maxActiveScans, 2);
  assert.deepEqual(results, ["page-1", "page-2", "page-3", "page-4"]);
});

test("writes source names and paths for cached PDFs to the manifest", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scode-cache-test-"));
  const cachedSha = "c".repeat(40);
  const uncachedSha = "d".repeat(40);
  try {
    fs.mkdirSync(path.join(root, ".ai-cache"), { recursive: true });
    fs.writeFileSync(cacheFile(root, cachedSha), "{}");
    const manifestPath = writeCacheManifest(root, [
      { path: "University/Program/Paper One.pdf", sha: cachedSha },
      { path: "University/Program/Paper Two.pdf", sha: uncachedSha }
    ]);

    assert.deepEqual(JSON.parse(fs.readFileSync(manifestPath, "utf8")), {
      version: 1,
      files: [{
        name: "Paper One.pdf",
        path: "University/Program/Paper One.pdf",
        sha: cachedSha
      }]
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("persists OCR failures so later runs can retry them", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scode-failure-test-"));
  const failure = {
    name: "Paper One.pdf",
    path: "University/Program/Paper One.pdf",
    sha: "e".repeat(40),
    attempts: 2,
    lastAttemptAt: "2026-12-08T06:00:00.000Z",
    error: "No readable text was extracted from the PDF."
  };
  try {
    fs.mkdirSync(path.join(root, ".ai-cache"), { recursive: true });
    writeFailureLog(root, new Map([[`${failure.sha}\0${failure.path}`, failure]]));
    assert.deepEqual([...readFailureLog(root).values()], [failure]);

    writeFailureLog(root, new Map());
    assert.deepEqual([...readFailureLog(root).values()], []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
