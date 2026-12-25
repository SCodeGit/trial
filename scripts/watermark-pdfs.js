"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { watermarkPdf } = require("./pdf-watermark");

const MANIFEST_FILE = ".watermark-manifest.json";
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

async function watermarkBatch(root, origin, limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("The batch limit must be between 1 and 100 PDFs.");
  }

  const pdfs = trackedPdfs(root);
  const previous = readManifest(root);
  const currentPaths = new Set(pdfs.map((pdf) => pdf.path));
  const files = new Map([...previous].filter(([filePath]) => currentPaths.has(filePath)));
  const changedPaths = [];
  let examined = 0;
  let watermarked = 0;
  for (const pdf of pdfs) {
    const entry = files.get(pdf.path);
    if (entry && (entry.sha === pdf.sha || entry.sourceSha === pdf.sha)) continue;
    if (examined >= limit) break;
    examined += 1;

    try {
      const source = execFileSync("git", ["cat-file", "blob", pdf.sha], {
        cwd: root,
        encoding: "buffer",
        maxBuffer: MAX_PDF_BYTES + 1
      });
      if (source.length > MAX_PDF_BYTES) {
        console.error(`Skipping ${pdf.path}: exceeds ${MAX_PDF_BYTES / (1024 * 1024)} MB.`);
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
    } catch (error) {
      console.error(`Could not watermark ${pdf.path}: ${error.message}`);
    }
  }

  const manifestPath = path.join(root, MANIFEST_FILE);
  const manifest = {
    version: 1,
    files: [...files.values()].sort((left, right) => left.path.localeCompare(right.path, "en"))
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(
    path.join(root, BATCH_FILE),
    changedPaths.map((filePath) => `:(literal)${filePath}\0`).join("")
  );
  console.log(`Examined ${examined} PDF(s); watermarked ${watermarked} PDF(s) in this batch.`);
  return watermarked;
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const origin = validateOrigin(process.env.WATERMARK_SITE_ORIGIN || "");
  const limitArgument = process.argv[2] || "20";
  if (!/^\d+$/.test(limitArgument)) {
    throw new Error("Usage: node scripts/watermark-pdfs.js [limit]");
  }
  watermarkBatch(root, origin, Number(limitArgument)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { parseGitTree, readManifest, trackedPdfs, validateOrigin, watermarkBatch };
