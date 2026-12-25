"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { watermarkPdf } = require("./pdf-watermark");

const MANIFEST_FILE = ".watermark-manifest.json";
const FAILURE_FILE = ".watermark-failures.json";
const BATCH_FILE = ".watermark-batch-files";
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const EXCLUDED_DIRECTORIES = new Set([
  ".ai-cache", ".github", "node_modules", "public-submissions", "watermark-preview"
]);

function parseGitTree(output) {
  return output.toString("utf8").split("\0").filter(Boolean).map((record) => {
    const tab = record.indexOf("\t");
    if (tab < 0) throw new Error("Git returned an invalid tree entry.");
    const [mode, type, sha] = record.slice(0, tab).split(" ");
    const filePath = record.slice(tab + 1);
    if (type !== "blob" || path.posix.extname(filePath).toLowerCase() !== ".pdf" ||
        filePath.split("/").some((part) => EXCLUDED_DIRECTORIES.has(part.toLowerCase()))) {
      return null;
    }
    if (!/^[a-f0-9]{40}$/.test(sha)) {
      throw new Error(`Git returned an invalid object ID for ${filePath}.`);
    }
    return { path: filePath, sha, mode };
  }).filter(Boolean).sort((left, right) => left.path.localeCompare(right.path, "en"));
}

function trackedPdfs(root) {
  const output = execFileSync(
    "git",
    ["ls-tree", "-r", "-z", "--full-tree", "HEAD"],
    { cwd: root, encoding: "buffer", maxBuffer: 32 * 1024 * 1024 }
  );
  return parseGitTree(output);
}

function readManifest(root) {
  const manifestPath = path.join(root, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) return new Map();
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`Could not read watermark manifest: ${error.message}`);
  }
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.files)) {
    throw new Error("The watermark manifest has an invalid format.");
  }
  const files = new Map();
  for (const entry of manifest.files) {
    if (!entry || typeof entry.path !== "string" ||
        !/^[a-f0-9]{40}$/.test(entry.sourceSha) ||
        !/^[a-f0-9]{40}$/.test(entry.sha)) {
      throw new Error("The watermark manifest contains an invalid entry.");
    }
    files.set(entry.path, entry);
  }
  return files;
}

function failureKey(pdf) {
  return `${pdf.path}\0${pdf.sha}`;
}

function readFailures(root, pdfs) {
  const failurePath = path.join(root, FAILURE_FILE);
  if (!fs.existsSync(failurePath)) return new Map();
  let log;
  try {
    log = JSON.parse(fs.readFileSync(failurePath, "utf8"));
  } catch (error) {
    throw new Error(`Could not read watermark failure log: ${error.message}`);
  }
  if (!log || log.version !== 1 || !Array.isArray(log.failures)) {
    throw new Error("The watermark failure log has an invalid format.");
  }

  const currentShas = new Map(pdfs.map((pdf) => [pdf.path, pdf.sha]));
  const failures = new Map();
  for (const entry of log.failures) {
    if (!entry || typeof entry.path !== "string" ||
        !/^[a-f0-9]{40}$/.test(entry.sha) ||
        !Number.isInteger(entry.attempts) || entry.attempts < 1 ||
        typeof entry.lastAttemptAt !== "string" ||
        typeof entry.lastAttemptRun !== "string" ||
        typeof entry.error !== "string" || !entry.error) {
      throw new Error("The watermark failure log contains an invalid entry.");
    }
    if (currentShas.get(entry.path) === entry.sha) {
      failures.set(`${entry.path}\0${entry.sha}`, entry);
    }
  }
  return failures;
}

function recordFailure(failures, pdf, runId, error) {
  const key = failureKey(pdf);
  const previous = failures.get(key);
  failures.set(key, {
    path: pdf.path,
    name: path.posix.basename(pdf.path),
    sha: pdf.sha,
    attempts: (previous ? previous.attempts : 0) + 1,
    lastAttemptAt: new Date().toISOString(),
    lastAttemptRun: runId,
    error: String(error && error.message || error).slice(0, 1000)
  });
}

function writeFailures(root, failures) {
  const log = {
    version: 1,
    failures: [...failures.values()].sort((left, right) =>
      left.path.localeCompare(right.path, "en")
    )
  };
  fs.writeFileSync(path.join(root, FAILURE_FILE), `${JSON.stringify(log, null, 2)}\n`);
}

function validateOrigin(value) {
  let origin;
  try {
    origin = new URL(value);
  } catch {
    throw new Error("WATERMARK_SITE_ORIGIN must be a valid HTTPS site origin.");
  }
  if (origin.protocol !== "https:" || origin.origin !== value.replace(/\/$/, "") ||
      origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("WATERMARK_SITE_ORIGIN must be a valid HTTPS site origin without a path.");
  }
  return origin.origin;
}

async function watermarkBatch(root, origin, limit, options = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("The batch limit must be between 1 and 100 PDFs.");
  }

  const pdfs = trackedPdfs(root);
  const previous = readManifest(root);
  const retryFailed = options.retryFailed === true;
  const runId = options.runId || process.env.GITHUB_RUN_ID || `local-${process.pid}`;
  const currentPaths = new Set(pdfs.map((pdf) => pdf.path));
  const files = new Map([...previous].filter(([filePath]) => currentPaths.has(filePath)));
  const failures = readFailures(root, pdfs);
  const changedPaths = [];
  let examined = 0;
  let watermarked = 0;
  let failedThisBatch = 0;

  const isEligible = (pdf) => {
    const entry = files.get(pdf.path);
    if (entry && (entry.sha === pdf.sha || entry.sourceSha === pdf.sha)) return false;
    const failure = failures.get(failureKey(pdf));
    if (retryFailed) return Boolean(failure && failure.lastAttemptRun !== runId);
    return !failure;
  };

  for (const pdf of pdfs) {
    if (!isEligible(pdf)) continue;
    if (examined >= limit) break;
    examined += 1;

    try {
      const source = execFileSync("git", ["cat-file", "blob", pdf.sha], {
        cwd: root,
        encoding: "buffer",
        maxBuffer: MAX_PDF_BYTES + 1
      });
      if (source.length > MAX_PDF_BYTES) {
        const error = new Error(`PDF exceeds ${MAX_PDF_BYTES / (1024 * 1024)} MB.`);
        recordFailure(failures, pdf, runId, error);
        failedThisBatch += 1;
        console.error(`Could not watermark ${pdf.path}: ${error.message}`);
        continue;
      }
      const result = await watermarkPdf(source, origin, { skipIfWatermarked: true });
      let resultSha = pdf.sha;
      if (result.changed) {
        const filePath = path.join(root, ...pdf.path.split("/"));
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, result.content);
        resultSha = execFileSync("git", ["hash-object", "-w", "--stdin"], {
          cwd: root,
          input: result.content,
          encoding: "utf8"
        }).trim();
        changedPaths.push(pdf.path);
        watermarked += 1;
        console.log(`Watermarked ${pdf.path}.`);
      } else {
        console.log(`Already watermarked ${pdf.path}.`);
      }
      files.set(pdf.path, { path: pdf.path, sourceSha: pdf.sha, sha: resultSha });
      failures.delete(failureKey(pdf));
    } catch (error) {
      recordFailure(failures, pdf, runId, error);
      failedThisBatch += 1;
      console.error(`Could not watermark ${pdf.path}: ${error && error.message || error}`);
    }
  }

  const manifestPath = path.join(root, MANIFEST_FILE);
  const manifest = {
    version: 1,
    files: [...files.values()].sort((left, right) => left.path.localeCompare(right.path, "en"))
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFailures(root, failures);
  fs.writeFileSync(
    path.join(root, BATCH_FILE),
    changedPaths.map((filePath) => `:(literal)${filePath}\0`).join("")
  );
  const result = {
    examined,
    watermarked,
    failedThisBatch,
    failed: failures.size,
    pending: pdfs.filter(isEligible).length
  };
  const resultPath = process.env.WATERMARK_BATCH_RESULT;
  if (resultPath) fs.writeFileSync(resultPath, `${JSON.stringify(result)}\n`);
  console.log(
    `Examined ${examined} PDF(s); watermarked ${watermarked}; ` +
    `${result.failedThisBatch} failed; ${result.pending} remain eligible.`
  );
  return result;
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const origin = validateOrigin(process.env.WATERMARK_SITE_ORIGIN || "");
  const limitArgument = process.argv[2] || "20";
  if (!/^\d+$/.test(limitArgument)) {
    throw new Error("Usage: node scripts/watermark-pdfs.js [limit]");
  }
  const retryFailedArgument = process.argv[3] || "false";
  if (!["true", "false"].includes(retryFailedArgument)) {
    throw new Error("The retry-failed option must be true or false.");
  }
  const runId = process.argv[4] || process.env.GITHUB_RUN_ID || `local-${process.pid}`;
  watermarkBatch(root, origin, Number(limitArgument), {
    retryFailed: retryFailedArgument === "true",
    runId
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseGitTree,
  readManifest,
  readFailures,
  trackedPdfs,
  validateOrigin,
  watermarkBatch
};
