"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } = require("pdf-lib");
const { WATERMARK_MARKER, watermarkPdf } = require("../scripts/pdf-watermark");
const { validateOrigin, watermarkBatch } = require("../scripts/watermark-pdfs");

async function makePdf() {
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]).drawText("Question content");
  return Buffer.from(await pdf.save());
}

test("watermarks every page once and records the active site origin", async () => {
  const source = await makePdf();
  const first = await watermarkPdf(source, "https://site.example");

  assert.equal(first.changed, true);
  const firstPdf = await PDFDocument.load(first.content);
  assert.equal(firstPdf.getPageCount(), 1);
  assert.match(firstPdf.getSubject(), /https:\/\/site\.example/);
  assert.ok(firstPdf.getKeywords().includes(WATERMARK_MARKER));
  const annotations = firstPdf.getPage(0).node.Annots();
  assert.equal(annotations.size(), 1);
  const annotation = annotations.lookup(0, PDFDict);
  const action = annotation.lookup(PDFName.of("A"), PDFDict);
  assert.equal(action.lookup(PDFName.of("URI"), PDFString).decodeText(), "https://site.example/");
  const rectangle = annotation.lookup(PDFName.of("Rect"), PDFArray).asArray().map((value) => value.asNumber());
  assert.ok(rectangle[1] >= 0 && rectangle[3] <= 30);

  const second = await watermarkPdf(first.content, "https://new-site.example", { skipIfWatermarked: true });
  assert.equal(second.changed, false);
  assert.deepEqual(second.content, first.content);
});

test("rejects PDFs that cannot be watermarked rather than publishing them unchanged", async () => {
  await assert.rejects(
    watermarkPdf(Buffer.from("%PDF-"), "https://site.example"),
    (error) => error.status === 422 && /could not be watermarked/.test(error.message)
  );
});

test("validates HTTPS site origins and watermarks tracked PDFs in bounded batches", async () => {
  assert.equal(validateOrigin("https://site.example"), "https://site.example");
  assert.throws(() => validateOrigin("http://site.example"), /HTTPS site origin/);
  assert.throws(() => validateOrigin("https://site.example/path"), /without a path/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scode-watermark-test-"));
  try {
    fs.mkdirSync(path.join(root, "College", "Program"), { recursive: true });
    fs.mkdirSync(path.join(root, "watermark-preview"), { recursive: true });
    fs.writeFileSync(path.join(root, "College", "Program", "One.pdf"), await makePdf());
    fs.writeFileSync(path.join(root, "College", "Program", "Two.pdf"), await makePdf());
    const previewPdf = await makePdf();
    fs.writeFileSync(path.join(root, "watermark-preview", "Sample.pdf"), previewPdf);
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["add", "."], { cwd: root, stdio: "ignore" });
    execFileSync("git", [
      "-c", "user.name=Watermark Test",
      "-c", "user.email=watermark-test@example.com",
      "commit", "-m", "Add sample PDFs"
    ], { cwd: root, stdio: "ignore" });

    assert.equal((await watermarkBatch(root, "https://site.example", 1)).watermarked, 1);
    execFileSync("git", [
      "add", "--sparse",
      "--pathspec-from-file=.watermark-batch-files",
      "--pathspec-file-nul"
    ], { cwd: root, stdio: "ignore" });
    execFileSync("git", [
      "add", "--", ".watermark-manifest.json", ".watermark-failures.json"
    ], { cwd: root, stdio: "ignore" });
    const staged = execFileSync("git", ["diff", "--cached", "--name-only"], {
      cwd: root,
      encoding: "utf8"
    }).trim().split(/\r?\n/);
    assert.ok(staged.includes("College/Program/One.pdf"));
    assert.ok(staged.includes(".watermark-manifest.json"));
    assert.ok(staged.includes(".watermark-failures.json"));

    assert.equal((await watermarkBatch(root, "https://site.example", 1)).watermarked, 1);
    assert.equal((await watermarkBatch(root, "https://site.example", 1)).watermarked, 0);

    const firstPdf = await PDFDocument.load(fs.readFileSync(path.join(root, "College", "Program", "One.pdf")));
    const secondPdf = await PDFDocument.load(fs.readFileSync(path.join(root, "College", "Program", "Two.pdf")));
    const untouchedPreview = fs.readFileSync(path.join(root, "watermark-preview", "Sample.pdf"));
    assert.ok(firstPdf.getKeywords().includes(WATERMARK_MARKER));
    assert.ok(secondPdf.getKeywords().includes(WATERMARK_MARKER));
    assert.deepEqual(untouchedPreview, previewPdf);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("records failures without blocking the queue and retries them once per run", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scode-watermark-failure-test-"));
  try {
    fs.mkdirSync(path.join(root, "College", "Program"), { recursive: true });
    fs.writeFileSync(path.join(root, "College", "Program", "Bad.pdf"), Buffer.from("%PDF-invalid"));
    fs.writeFileSync(path.join(root, "College", "Program", "Good.pdf"), await makePdf());
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["add", "."], { cwd: root, stdio: "ignore" });
    execFileSync("git", [
      "-c", "user.name=Watermark Test",
      "-c", "user.email=watermark-test@example.com",
      "commit", "-m", "Add test PDFs"
    ], { cwd: root, stdio: "ignore" });

    const first = await watermarkBatch(root, "https://site.example", 1, { runId: "all-run" });
    assert.equal(first.failedThisBatch, 1);
    assert.equal(first.pending, 1);

    const second = await watermarkBatch(root, "https://site.example", 1, { runId: "all-run" });
    assert.equal(second.watermarked, 1);
    assert.equal(second.pending, 0);

    const retry = await watermarkBatch(root, "https://site.example", 10, {
      retryFailed: true,
      runId: "retry-run"
    });
    assert.equal(retry.failedThisBatch, 1);
    assert.equal(retry.pending, 0);

    const repeated = await watermarkBatch(root, "https://site.example", 10, {
      retryFailed: true,
      runId: "retry-run"
    });
    assert.equal(repeated.examined, 0);
    assert.equal(repeated.pending, 0);

    const failureLog = JSON.parse(fs.readFileSync(path.join(root, ".watermark-failures.json"), "utf8"));
    assert.equal(failureLog.failures.length, 1);
    assert.equal(failureLog.failures[0].path, "College/Program/Bad.pdf");
    assert.equal(failureLog.failures[0].attempts, 2);
    assert.equal(failureLog.failures[0].lastAttemptRun, "retry-run");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
