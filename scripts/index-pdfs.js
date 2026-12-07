"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CACHE_DIRECTORY = ".ai-cache";
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 200;
const MAX_PAGE_TEXT_CHARS = 12000;
const MAX_DOCUMENT_TEXT_CHARS = 250000;
const EXCLUDED_DIRECTORIES = new Set([CACHE_DIRECTORY, ".github", "node_modules"]);

function parseGitTree(output) {
  const entries = [];
  for (const record of output.toString("utf8").split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    if (tab < 0) throw new Error("Git returned an invalid tree entry.");
    const [mode, type, sha] = record.slice(0, tab).split(" ");
    const filePath = record.slice(tab + 1);
    if (type !== "blob" || path.posix.extname(filePath).toLowerCase() !== ".pdf") continue;
    if (filePath.split("/").some((part) => EXCLUDED_DIRECTORIES.has(part))) continue;
    if (!/^[a-f0-9]{40}$/.test(sha)) {
      throw new Error(`Git returned an invalid object ID for ${filePath}.`);
    }
    entries.push({ path: filePath, sha, mode });
  }
  return entries.sort((left, right) => left.path.localeCompare(right.path, "en"));
}

function trackedPdfs(root) {
  const output = execFileSync(
    "git",
    ["ls-tree", "-r", "-z", "--full-tree", "HEAD"],
    { cwd: root, encoding: "buffer", maxBuffer: 32 * 1024 * 1024 }
  );
  return parseGitTree(output);
}

function cacheFile(root, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("A valid Git blob SHA is required.");
  return path.join(root, CACHE_DIRECTORY, `${sha}.json`);
}

function normalizeText(value) {
  return String(value || "").replace(/\x00/g, "").replace(/\x0c/g, "\n").trim();
}

function commandOutput(command, args, options) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      timeout: 90000,
      ...options
    });
  } catch (error) {
    const detail = error.stderr ? String(error.stderr).trim() : error.message;
    throw new Error(`${command} failed: ${detail}`);
  }
}

function pdfPageCount(pdfPath) {
  const output = commandOutput("pdfinfo", [pdfPath], { timeout: 15000 });
  const match = output.match(/^Pages:\s+(\d+)\s*$/m);
  if (!match) throw new Error("Could not determine the PDF page count.");
  const count = Number(match[1]);
  if (count < 1 || count > MAX_PAGES) {
    throw new Error(`The PDF must contain between 1 and ${MAX_PAGES} pages.`);
  }
  return count;
}

function ocrPage(pdfPath, pageNumber, tempDirectory) {
  const prefix = path.join(tempDirectory, `page-${pageNumber}`);
  commandOutput("pdftoppm", [
    "-f", String(pageNumber),
    "-l", String(pageNumber),
    "-singlefile",
    "-png",
    "-r", "180",
    pdfPath,
    prefix
  ]);
  return normalizeText(commandOutput("tesseract", [
    `${prefix}.png`,
    "stdout",
    "-l",
    "eng"
  ]));
}

function extractPages(pdfPath) {
  const pageCount = pdfPageCount(pdfPath);
  const extracted = commandOutput("pdftotext", ["-layout", pdfPath, "-"]);
  const textPages = extracted.split("\f");
  while (textPages.length < pageCount) textPages.push("");

  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "scode-ocr-"));
  const pages = [];
  let usedChars = 0;
  try {
    for (let index = 0; index < pageCount; index += 1) {
      let text = normalizeText(textPages[index]);
      if (text.length < 40) text = ocrPage(pdfPath, index + 1, tempDirectory);
      const remaining = MAX_DOCUMENT_TEXT_CHARS - usedChars;
      text = text.slice(0, Math.min(MAX_PAGE_TEXT_CHARS, remaining));
      if (text) {
        pages.push({ page: index + 1, text });
        usedChars += text.length;
      }
      if (usedChars >= MAX_DOCUMENT_TEXT_CHARS) break;
    }
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
  if (!pages.length) throw new Error("No readable text was extracted from the PDF.");
  return { pages, pageCount };
}

function indexBatch(root, limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("The batch limit must be between 1 and 100 PDFs.");
  }

  const cacheDirectory = path.join(root, CACHE_DIRECTORY);
  fs.mkdirSync(cacheDirectory, { recursive: true });
  let indexed = 0;
  let failed = 0;
  let skippedLarge = 0;

  for (const pdf of trackedPdfs(root)) {
    const destination = cacheFile(root, pdf.sha);
    if (fs.existsSync(destination)) continue;

    const pdfPath = path.join(root, ...pdf.path.split("/"));
    const size = fs.statSync(pdfPath).size;
    if (size > MAX_PDF_BYTES) {
      console.log(`Skipping ${pdf.path}: file exceeds ${MAX_PDF_BYTES / (1024 * 1024)} MB.`);
      skippedLarge += 1;
      continue;
    }

    let indexedDocument;
    try {
      indexedDocument = extractPages(pdfPath);
    } catch (error) {
      console.error(`Could not index ${pdf.path}: ${error.message}`);
      failed += 1;
      continue;
    }
    const { pages, pageCount } = indexedDocument;
    const payload = {
      version: 1,
      sha: pdf.sha,
      indexedAt: new Date().toISOString(),
      pageCount,
      pages
    };
    const temporaryPath = `${destination}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(payload));
    fs.renameSync(temporaryPath, destination);
    indexed += 1;
    console.log(`Indexed ${pdf.path} (${pageCount} pages, ${pdf.sha}).`);
    if (indexed >= limit) break;
  }

  console.log(`Indexed ${indexed} PDF(s); failed ${failed}; skipped ${skippedLarge} oversized PDF(s).`);
  return indexed;
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const limitArgument = process.argv[2] || "20";
  if (!/^\d+$/.test(limitArgument)) throw new Error("Usage: node scripts/index-pdfs.js [limit]");
  indexBatch(root, Number(limitArgument));
}

module.exports = { cacheFile, parseGitTree };
