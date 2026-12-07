"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const { cacheFile, parseGitTree } = require("../scripts/index-pdfs");

test("parses tracked PDFs and excludes cache paths and non-PDF files", () => {
  const pdfSha = "a".repeat(40);
  const otherSha = "b".repeat(40);
  const output = Buffer.from(
    `100644 blob ${pdfSha}\tUniversity/Program/Paper One.PDF\0` +
    `100644 blob ${otherSha}\t.ai-cache/old.pdf\0` +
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
