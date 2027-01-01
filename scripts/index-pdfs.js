"use strict";

const { execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CACHE_DIRECTORY = ".ai-cache";
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 200;
const MAX_PAGE_TEXT_CHARS = 12000;
const MAX_DOCUMENT_TEXT_CHARS = 250000;
const OCR_PAGE_CONCURRENCY = 2;
const EXCLUDED_DIRECTORIES = new Set([CACHE_DIRECTORY, ".github", "node_modules", "public-submissions"]);

function shouldAttemptPdf(mode, hasCache, hasFailure) {
  if (hasCache) return false;
  if (mode === "new") return !hasFailure;
  if (mode === "retry") return hasFailure;
  return mode === "all";
}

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

function writeCacheManifest(root, pdfs) {
  const manifestPath = path.join(root, CACHE_DIRECTORY, "manifest.json");
  const manifest = {
    version: 1,
    files: pdfs
      .filter((pdf) => fs.existsSync(cacheFile(root, pdf.sha)))
      .map((pdf) => ({
        name: path.posix.basename(pdf.path),
        path: pdf.path,
        sha: pdf.sha
      }))
  };
  const contents = `${JSON.stringify(manifest, null, 2)}\n`;
  if (fs.existsSync(manifestPath) && fs.readFileSync(manifestPath, "utf8") === contents) {
    return manifestPath;
  }
  const temporaryPath = `${manifestPath}.tmp`;
  fs.writeFileSync(temporaryPath, contents);
  fs.renameSync(temporaryPath, manifestPath);
  return manifestPath;
}

function failureKey(failure) {
  return `${failure.sha}\0${failure.path}`;
}

function readFailureLog(root) {
  const failurePath = path.join(root, CACHE_DIRECTORY, "failures.json");
  if (!fs.existsSync(failurePath)) return new Map();
  let log;
  try {
    log = JSON.parse(fs.readFileSync(failurePath, "utf8"));
  } catch (error) {
    throw new Error(`Could not read OCR failure log: ${error.message}`);
  }
  if (!log || log.version !== 1 || !Array.isArray(log.failures)) {
    throw new Error("The OCR failure log has an invalid format.");
  }
  const failures = new Map();
  for (const failure of log.failures) {
    if (!failure || !/^[a-f0-9]{40}$/.test(failure.sha) ||
        typeof failure.path !== "string" || !failure.path ||
        typeof failure.name !== "string" || !failure.name ||
        !Number.isInteger(failure.attempts) || failure.attempts < 1 ||
        typeof failure.lastAttemptAt !== "string" ||
        typeof failure.error !== "string" || !failure.error) {
      throw new Error("The OCR failure log contains an invalid entry.");
    }
    failures.set(failureKey(failure), failure);
  }
  return failures;
}

function writeFailureLog(root, failures) {
  const failurePath = path.join(root, CACHE_DIRECTORY, "failures.json");
  const contents = `${JSON.stringify({
    version: 1,
    failures: [...failures.values()].sort((left, right) =>
      left.path.localeCompare(right.path, "en")
    )
  }, null, 2)}\n`;
  if (fs.existsSync(failurePath) && fs.readFileSync(failurePath, "utf8") === contents) {
    return failurePath;
  }
  const temporaryPath = `${failurePath}.tmp`;
  fs.writeFileSync(temporaryPath, contents);
  fs.renameSync(temporaryPath, failurePath);
  return failurePath;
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

function commandOutputAsync(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      timeout: 90000,
      ...options
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = stderr ? String(stderr).trim() : error.message;
        reject(new Error(`${command} failed: ${detail}`));
        return;
      }
      resolve(stdout);
    });
  });
}

async function mapWithConcurrency(items, concurrency, mapper) {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("Concurrency must be a positive integer.");
  }
  const results = new Array(items.length);
  let nextIndex = 0;
  let failed = false;
  let failure;
  async function worker() {
    while (!failed) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await mapper(items[index], index);
      } catch (error) {
        failed = true;
        failure = error;
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  );
  if (failed) throw failure;
  return results;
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

async function ocrPage(pdfPath, pageNumber, tempDirectory) {
  const prefix = path.join(tempDirectory, `page-${pageNumber}`);
  await commandOutputAsync("pdftoppm", [
    "-f", String(pageNumber),
    "-l", String(pageNumber),
    "-singlefile",
    "-png",
    "-r", "180",
    pdfPath,
    prefix
  ]);
  return normalizeText(await commandOutputAsync("tesseract", [
    `${prefix}.png`,
    "stdout",
    "-l",
    "eng"
  ]));
}

async function extractPages(pdfPath) {
  const pageCount = pdfPageCount(pdfPath);
  const extracted = commandOutput("pdftotext", ["-layout", pdfPath, "-"]);
  const textPages = extracted.split("\f");
  while (textPages.length < pageCount) textPages.push("");

  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "scode-ocr-"));
  const pages = [];
  let usedChars = 0;
  try {
    for (let start = 0; start < pageCount; start += OCR_PAGE_CONCURRENCY) {
      const indexes = Array.from(
        { length: Math.min(OCR_PAGE_CONCURRENCY, pageCount - start) },
        (_, offset) => start + offset
      );
      const batch = await mapWithConcurrency(indexes, OCR_PAGE_CONCURRENCY, async (index) => {
        let text = normalizeText(textPages[index]);
        if (text.length < 40) text = await ocrPage(pdfPath, index + 1, tempDirectory);
        return { page: index + 1, text };
      });
      for (const page of batch) {
        const remaining = MAX_DOCUMENT_TEXT_CHARS - usedChars;
        const text = page.text.slice(0, Math.min(MAX_PAGE_TEXT_CHARS, remaining));
        if (text) {
          pages.push({ page: page.page, text });
          usedChars += text.length;
        }
        if (usedChars >= MAX_DOCUMENT_TEXT_CHARS) break;
      }
      if (usedChars >= MAX_DOCUMENT_TEXT_CHARS) break;
    }
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
  if (!pages.length) throw new Error("No readable text was extracted from the PDF.");
  return { pages, pageCount };
}

async function indexBatch(root, limit, mode = "new") {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("The batch limit must be between 1 and 100 PDFs.");
  }
  if (!["new", "retry", "all"].includes(mode)) {
    throw new Error("The index mode must be new, retry, or all.");
  }

  const cacheDirectory = path.join(root, CACHE_DIRECTORY);
  fs.mkdirSync(cacheDirectory, { recursive: true });
  const pdfs = trackedPdfs(root);
  const failures = readFailureLog(root);
  let indexed = 0;
  let failed = 0;
  let skippedLarge = 0;
  let attempted = 0;

  for (const pdf of pdfs) {
    const destination = cacheFile(root, pdf.sha);
    const key = failureKey(pdf);
    if (fs.existsSync(destination)) {
      failures.delete(key);
      continue;
    }
    if (!shouldAttemptPdf(mode, false, failures.has(key))) continue;

    const pdfPath = path.join(root, ...pdf.path.split("/"));
    const size = fs.statSync(pdfPath).size;
    attempted += 1;
    if (size > MAX_PDF_BYTES) {
      console.log(`Skipping ${pdf.path}: file exceeds ${MAX_PDF_BYTES / (1024 * 1024)} MB.`);
      const previous = failures.get(key);
      failures.set(key, {
        name: path.posix.basename(pdf.path),
        path: pdf.path,
        sha: pdf.sha,
        attempts: (previous ? previous.attempts : 0) + 1,
        lastAttemptAt: new Date().toISOString(),
        error: `File exceeds the ${MAX_PDF_BYTES / (1024 * 1024)} MB OCR size limit.`
      });
      failed += 1;
      skippedLarge += 1;
      if (attempted >= limit) break;
      continue;
    }

    let indexedDocument;
    try {
      indexedDocument = await extractPages(pdfPath);
    } catch (error) {
      console.error(`Could not index ${pdf.path}: ${error.message}`);
      const previous = failures.get(key);
      failures.set(key, {
        name: path.posix.basename(pdf.path),
        path: pdf.path,
        sha: pdf.sha,
        attempts: (previous ? previous.attempts : 0) + 1,
        lastAttemptAt: new Date().toISOString(),
        error: String(error.message || error).slice(0, 2000)
      });
      failed += 1;
      if (attempted >= limit) break;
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
    failures.delete(key);
    indexed += 1;
    console.log(`Indexed ${pdf.path} (${pageCount} pages, ${pdf.sha}).`);
    if (attempted >= limit) break;
  }

  writeCacheManifest(root, pdfs);
  const trackedFailures = new Map();
  const trackedKeys = new Set(pdfs.map(failureKey));
  for (const [key, failure] of failures) {
    if (trackedKeys.has(key) && !fs.existsSync(cacheFile(root, failure.sha))) {
      trackedFailures.set(key, failure);
    }
  }
  writeFailureLog(root, trackedFailures);
  console.log(`Attempted ${attempted} PDF(s) in ${mode} mode; indexed ${indexed}; failed ${failed}; skipped ${skippedLarge} oversized PDF(s); ${trackedFailures.size} failure(s) tracked for retry.`);
  return indexed;
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const limitArgument = process.argv[2] || "20";
  if (!/^\d+$/.test(limitArgument)) throw new Error("Usage: node scripts/index-pdfs.js [limit]");
  const mode = process.argv[3] || "new";
  indexBatch(root, Number(limitArgument), mode).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  cacheFile,
  mapWithConcurrency,
  parseGitTree,
  readFailureLog,
  shouldAttemptPdf,
  trackedPdfs,
  writeCacheManifest,
  writeFailureLog
};
