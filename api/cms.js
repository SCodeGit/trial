"use strict";

const crypto = require("node:crypto");

const OWNER = process.env.CMS_GITHUB_OWNER || "SCodeGit";
const REPOSITORY = process.env.CMS_GITHUB_REPOSITORY || "trial";
const BRANCH = process.env.CMS_GITHUB_BRANCH || "main";
const INVITE_FILE = ".cms-invites.json";
const FILE_OWNERS_FILE = ".cms-file-owners.json";
const SESSION_COOKIE = "scode_cms_session";
const PUBLIC_UPLOAD_COOKIE = "scode_public_upload";
const SESSION_MAX_AGE = 14 * 24 * 60 * 60;
const ADMIN_MAX_AGE = 8 * 60 * 60;
const PUBLIC_UPLOAD_SESSION_MAX_AGE = 2 * 60 * 60;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;
const PUBLIC_SUBMISSIONS_ROOT = "public-submissions";
const PUBLIC_SUBMISSION_PAGE_SIZE = 50;
const PUBLIC_UPLOAD_RATE_WINDOW_MS = 60 * 60 * 1000;
const PUBLIC_UPLOAD_MAX_PER_WINDOW = 8;
const GITHUB_API = "https://api.github.com";
const BOT_ADMIN_ACTIONS = new Set([
  "dashboard",
  "save-settings",
  "save-messages",
  "reset-messages",
  "save-semester",
  "delete-semester",
  "save-promo",
  "delete-promo",
  "search-user",
  "grant-pass",
  "revoke-pass",
  "list-papers",
  "set-paper-diagram",
  "sync-questions"
]);

function respond(res, status, value) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(value));
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function hmac(secret, value) {
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

function sessionSecret() {
  const value = process.env.CMS_SESSION_SECRET;
  if (!value || value.length < 32) {
    throw new Error("CMS_SESSION_SECRET must be set to a random value of at least 32 characters.");
  }
  return value;
}

function makeSession(role, maxAge, sessionId) {
  const expiresAt = Date.now() + maxAge * 1000;
  const payload = Buffer.from(JSON.stringify({
    role,
    expiresAt,
    nonce: crypto.randomBytes(16).toString("base64url"),
    ...(sessionId ? { sessionId } : {})
  })).toString("base64url");
  return `${payload}.${hmac(sessionSecret(), payload)}`;
}

function readSession(req) {
  const cookieHeader = req.headers.cookie || "";
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!match) return null;

  const parts = match[1].split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!safeEqual(signature, hmac(sessionSecret(), payload))) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!["admin", "contributor"].includes(data.role) || data.expiresAt <= Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function setSession(res, role, sessionId) {
  const maxAge = role === "admin" ? ADMIN_MAX_AGE : SESSION_MAX_AGE;
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${makeSession(role, maxAge, sessionId)}; Path=/api/cms; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`
  );
}

function clearSession(res) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Path=/api/cms; Max-Age=0; HttpOnly; Secure; SameSite=Strict`
  );
}

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  const forwardedHost = req.headers["x-forwarded-host"] || req.headers.host;
  const expected = process.env.CMS_SITE_ORIGIN || `https://${forwardedHost}`;
  if (origin !== expected) {
    throw new Error("This request must come from the CMS website.");
  }
}

function checkPublicUploadOrigin(req) {
  const origin = req.headers.origin;
  const forwardedHost = req.headers["x-forwarded-host"] || req.headers.host;
  const expected = process.env.CMS_SITE_ORIGIN || `https://${forwardedHost}`;
  if (!origin || origin !== expected) {
    const error = new Error("Open the public upload page on the SCode Past Questions website to submit files.");
    error.status = 403;
    throw error;
  }
}

function readPublicUploadSession(req) {
  const cookieHeader = req.headers.cookie || "";
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${PUBLIC_UPLOAD_COOKIE}=([^;]+)`));
  if (!match) return null;
  const parts = match[1].split(".");
  if (parts.length !== 2 || !safeEqual(parts[1], hmac(sessionSecret(), parts[0]))) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (typeof data.nonce !== "string" || data.expiresAt <= Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function setPublicUploadSession(res) {
  const maxAge = PUBLIC_UPLOAD_SESSION_MAX_AGE;
  const session = {
    nonce: crypto.randomBytes(16).toString("base64url"),
    expiresAt: Date.now() + maxAge * 1000
  };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  res.setHeader(
    "Set-Cookie",
    `${PUBLIC_UPLOAD_COOKIE}=${payload}.${hmac(sessionSecret(), payload)}; Path=/api/cms; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`
  );
  return session;
}

function checkPublicUploadRateLimit(req) {
  if (!globalThis.__scodePublicUploadAttempts) {
    globalThis.__scodePublicUploadAttempts = new Map();
  }
  const attempts = globalThis.__scodePublicUploadAttempts;
  const forwardedFor = req.headers["x-forwarded-for"];
  const clientIp = typeof forwardedFor === "string" ? forwardedFor.split(",")[0].trim() : "unknown";
  const key = hmac(sessionSecret(), `public-upload:${clientIp || "unknown"}`);
  const now = Date.now();
  for (const [fingerprint, timestamps] of attempts) {
    const recent = timestamps.filter((timestamp) => now - timestamp < PUBLIC_UPLOAD_RATE_WINDOW_MS);
    if (recent.length) attempts.set(fingerprint, recent);
    else attempts.delete(fingerprint);
  }
  const recent = attempts.get(key) || [];
  if (recent.length >= PUBLIC_UPLOAD_MAX_PER_WINDOW) {
    const error = new Error("Too many files submitted from this connection. Please try again later.");
    error.status = 429;
    throw error;
  }
  if (!attempts.has(key) && attempts.size >= 5000) {
    const error = new Error("Public uploads are temporarily busy. Please try again later.");
    error.status = 503;
    throw error;
  }
  recent.push(now);
  attempts.set(key, recent);
}

function githubPath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function githubHeaders() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("The site administrator must configure the GitHub token on the hosting service.");
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

async function githubRequest(path, method, body) {
  const query = method === "GET" ? `?ref=${encodeURIComponent(BRANCH)}` : "";
  return githubApiRequest(
    `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/contents/${githubPath(path)}${query}`,
    method,
    body
  );
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function githubApiRequest(path, method, body) {
  const response = await fetch(`${GITHUB_API}${path}`, {
    method,
    headers: {
      ...githubHeaders(),
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`GitHub returned an unreadable response (HTTP ${response.status}).`);
    }
  }
  if (!response.ok) {
    const message = data && typeof data.message === "string" ? data.message : "The GitHub request failed.";
    const error = new Error(`GitHub API (HTTP ${response.status}): ${message}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function githubReadApi(path) {
  return githubApiRequest(path, "GET");
}

async function readGithubWorkflowAnalytics() {
  const repoPath = `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}`;
  const [tree, failuresResult, workflowsResult] = await Promise.all([
    githubReadApi(`${repoPath}/git/trees/${encodeURIComponent(BRANCH)}?recursive=1`),
    githubReadApi(`${repoPath}/contents/.ai-cache/failures.json?ref=${encodeURIComponent(BRANCH)}`)
      .catch((error) => error.status === 404 ? null : Promise.reject(error)),
    githubReadApi(`${repoPath}/actions/workflows?per_page=100`)
      .catch((error) => ({ error: error.message, workflows: [] }))
  ]);
  const entries = Array.isArray(tree.tree) ? tree.tree : [];
  const pdfs = entries.filter((entry) => entry.type === "blob" && entry.path.toLowerCase().endsWith(".pdf") &&
    !entry.path.split("/").some((part) => [".ai-cache", ".github", "node_modules", "public-submissions"].includes(part)));
  const cacheShas = new Set(entries
    .filter((entry) => entry.type === "blob" && /^\.ai-cache\/[a-f0-9]{40}\.json$/.test(entry.path))
    .map((entry) => entry.path.slice(".ai-cache/".length, -".json".length)));
  let failures = [];
  if (failuresResult && typeof failuresResult.content === "string") {
    try {
      const parsed = JSON.parse(Buffer.from(failuresResult.content.replace(/\s/g, ""), "base64").toString("utf8"));
      failures = Array.isArray(parsed.failures) ? parsed.failures : [];
    } catch {
      failures = [];
    }
  }
  const workflows = Array.isArray(workflowsResult.workflows) ? workflowsResult.workflows.slice() : [];
  const listedPaths = new Set(workflows.map((workflow) => workflow.path));
  for (const fileName of ["ai-ocr-index.yml", "ai-ocr-retry.yml"]) {
    const path = `.github/workflows/${fileName}`;
    if (listedPaths.has(path)) continue;
    try {
      workflows.push(await githubReadApi(`${repoPath}/actions/workflows/${encodeURIComponent(fileName)}`));
    } catch (error) {
      workflows.push({
        id: fileName,
        name: fileName === "ai-ocr-index.yml" ? "Index past-question PDFs" : "Retry failed past-question OCR",
        path,
        state: error.status === 404 ? "deleted" : "unavailable",
        html_url: `https://github.com/${OWNER}/${REPOSITORY}/actions/workflows/${fileName}`
      });
    }
  }
  const workflowDetails = await mapWithConcurrency(workflows, 3, async (workflow) => {
    try {
      const runData = await githubReadApi(`${repoPath}/actions/workflows/${encodeURIComponent(workflow.id)}/runs?per_page=5`);
      const runs = await mapWithConcurrency(Array.isArray(runData.workflow_runs) ? runData.workflow_runs : [], 3, async (run) => {
        let jobs = [];
        try {
          const jobData = await githubReadApi(`${repoPath}/actions/runs/${encodeURIComponent(run.id)}/jobs?per_page=100`);
          jobs = (Array.isArray(jobData.jobs) ? jobData.jobs : []).map((job) => ({
            name: job.name,
            conclusion: job.conclusion,
            steps: (Array.isArray(job.steps) ? job.steps : [])
              .filter((step) => ["failure", "cancelled", "timed_out", "action_required"].includes(step.conclusion))
              .map((step) => ({ name: step.name, conclusion: step.conclusion }))
          }));
        } catch (error) {
          jobs = [{ name: "Job details unavailable", conclusion: "unknown", error: error.message }];
        }
        const started = Date.parse(run.run_started_at || run.created_at);
        const ended = Date.parse(run.updated_at || run.created_at);
        return {
          runNumber: run.run_number, event: run.event, status: run.status, conclusion: run.conclusion,
          branch: run.head_branch, commitMessage: run.head_commit?.message || "", createdAt: run.created_at,
          updatedAt: run.updated_at,
          durationSeconds: Number.isFinite(started) && Number.isFinite(ended) ? Math.max(0, Math.round((ended - started) / 1000)) : null,
          url: run.html_url, jobs
        };
      });
      return { id: workflow.id, name: workflow.name, path: workflow.path, state: workflow.state, url: workflow.html_url, runs };
    } catch (error) {
      return { id: workflow.id, name: workflow.name, path: workflow.path, state: workflow.state, url: workflow.html_url, error: error.message, runs: [] };
    }
  });
  return {
    repository: `${OWNER}/${REPOSITORY}`,
    branch: BRANCH,
    updatedAt: new Date().toISOString(),
    ocr: {
      totalPdfs: pdfs.length,
      cachedPdfs: pdfs.filter((pdf) => cacheShas.has(pdf.sha)).length,
      uncachedPdfs: Math.max(0, pdfs.length - pdfs.filter((pdf) => cacheShas.has(pdf.sha)).length),
      cachePercent: pdfs.length ? Math.round(pdfs.filter((pdf) => cacheShas.has(pdf.sha)).length / pdfs.length * 1000) / 10 : 0,
      failureCount: failures.length,
      failures: failures.slice(0, 20).map((failure) => ({
        name: failure.name, path: failure.path, attempts: failure.attempts,
        lastAttemptAt: failure.lastAttemptAt, error: String(failure.error || "Unknown OCR error").slice(0, 500)
      })),
      treeTruncated: Boolean(tree.truncated)
    },
    workflowAccessError: workflowsResult.error || null,
    workflows: workflowDetails
  };
}

async function readInvites() {
  try {
    const file = await githubRequest(INVITE_FILE, "GET");
    const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
    const data = JSON.parse(content);
    if (!data || !Array.isArray(data.invites)) throw new Error("Invite data in GitHub is invalid.");
    return {
      invites: data.invites,
      sha: file.sha,
      contributorsRevokedBefore: data.contributorsRevokedBefore || null
    };
  } catch (error) {
    if (error.status === 404) {
      return { invites: [], sha: null, contributorsRevokedBefore: null };
    }
    throw error;
  }
}

async function writeInvites(invites, sha, contributorsRevokedBefore) {
  const body = {
    message: "Update CMS invite access",
    content: Buffer.from(JSON.stringify({
      invites,
      ...(contributorsRevokedBefore ? { contributorsRevokedBefore } : {})
    }, null, 2)).toString("base64"),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  return githubRequest(INVITE_FILE, "PUT", body);
}

function contributorNameKey() {
  return Buffer.from(crypto.hkdfSync(
    "sha256",
    Buffer.from(invitePepper(), "utf8"),
    Buffer.alloc(0),
    Buffer.from("scode-cms-contributor-names-v1"),
    32
  ));
}

function encryptContributorName(name, inviteId) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", contributorNameKey(), iv);
  cipher.setAAD(Buffer.from(inviteId));
  const ciphertext = Buffer.concat([cipher.update(name, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

function decryptContributorName(encryptedName, inviteId) {
  const encrypted = Buffer.from(encryptedName, "base64url");
  if (encrypted.length < 28) throw new Error("Stored contributor information is invalid.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", contributorNameKey(), encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(inviteId));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([
    decipher.update(encrypted.subarray(28)),
    decipher.final()
  ]).toString("utf8");
}

function normalizeContributorName(value) {
  if (typeof value !== "string") {
    const error = new Error("Enter your name to redeem the invite.");
    error.status = 400;
    throw error;
  }
  const name = value.trim().replace(/\s+/g, " ");
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    const error = new Error("Enter a name between 1 and 80 characters.");
    error.status = 400;
    throw error;
  }
  return name;
}

async function activeSession(req) {
  const session = readSession(req);
  if (!session) return null;
  if (!session.sessionId) return session;
  const { invites, contributorsRevokedBefore } = await readInvites();
  const revokedBefore = Date.parse(contributorsRevokedBefore);
  const maxAge = session.role === "admin" ? ADMIN_MAX_AGE : SESSION_MAX_AGE;
  const issuedAt = session.expiresAt - maxAge * 1000;
  if (Number.isFinite(revokedBefore) && issuedAt <= revokedBefore) return null;
  const invitation = invites.find((item) => item.sessionId === session.sessionId);
  const expiresAt = Date.parse(invitation && invitation.sessionExpiresAt);
  if (!invitation || invitation.revokedAt || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return null;
  }
  const invitedRole = invitation.role === "admin" ? "admin" : "contributor";
  if (session.role !== invitedRole) return null;
  if (session.role === "admin") return session;
  return {
    ...session,
    contributorName: decryptContributorName(invitation.encryptedName, invitation.id)
  };
}

async function readFileOwners() {
  try {
    const file = await githubRequest(FILE_OWNERS_FILE, "GET");
    const data = JSON.parse(Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8"));
    if (!data || !Array.isArray(data.files) || data.files.some((entry) =>
      !entry || typeof entry.path !== "string" || typeof entry.ownerNonce !== "string"
    )) {
      throw new Error("PDF ownership data in GitHub is invalid.");
    }
    return { files: data.files, sha: file.sha };
  } catch (error) {
    if (error.status === 404) return { files: [], sha: null };
    throw error;
  }
}

async function createGitBlob(content) {
  return githubApiRequest(
    `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/git/blobs`,
    "POST",
    { content: Buffer.from(content).toString("base64"), encoding: "base64" }
  );
}

async function commitGitTree(message, entries) {
  const repositoryPath = `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}`;
  const reference = await githubApiRequest(
    `${repositoryPath}/git/ref/heads/${githubPath(BRANCH)}`,
    "GET"
  );
  const parentSha = reference.object.sha;
  const parent = await githubApiRequest(`${repositoryPath}/git/commits/${parentSha}`, "GET");
  const tree = await githubApiRequest(`${repositoryPath}/git/trees`, "POST", {
    base_tree: parent.tree.sha,
    tree: entries
  });
  const commit = await githubApiRequest(`${repositoryPath}/git/commits`, "POST", {
    message,
    tree: tree.sha,
    parents: [parentSha]
  });
  await githubApiRequest(
    `${repositoryPath}/git/refs/heads/${githubPath(BRANCH)}`,
    "PATCH",
    { sha: commit.sha, force: false }
  );
  return commit;
}

async function ownerManifestEntry(files) {
  const blob = await createGitBlob(JSON.stringify({ files }, null, 2));
  return { path: FILE_OWNERS_FILE, mode: "100644", type: "blob", sha: blob.sha };
}

function validatePath(path, expectedSegments) {
  if (typeof path !== "string") {
    const error = new Error("Choose a destination folder.");
    error.status = 400;
    throw error;
  }
  const segments = path.split("/");
  if (segments.length !== expectedSegments || segments.some((segment) =>
    !segment || segment === "." || segment === ".." ||
    segment.trim() !== segment || /[\u0000-\u001f\\]/.test(segment)
  )) {
    const error = new Error("The selected GitHub folder path is invalid.");
    error.status = 400;
    throw error;
  }
  return segments;
}

function validPublicSubmissionId(id) {
  return typeof id === "string" &&
    /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(id);
}

function publicSubmissionIdTimestamp(id) {
  const match = id.match(/^([0-9]{13})-/);
  return match ? Number(match[1]) : 0;
}

async function listPublicSubmissionDirectories() {
  const directories = [];
  for (let page = 1; page <= 10; page += 1) {
    const path = `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/contents/${githubPath(PUBLIC_SUBMISSIONS_ROOT)}?ref=${encodeURIComponent(BRANCH)}&per_page=100&page=${page}`;
    let entries;
    try {
      entries = await githubApiRequest(path, "GET");
    } catch (error) {
      if (error.status === 404 && page === 1) return [];
      throw error;
    }
    if (!Array.isArray(entries)) throw new Error("The public submission inbox is not a folder.");
    directories.push(...entries.filter((entry) => entry.type === "dir" && validPublicSubmissionId(entry.name)));
    if (entries.length < 100) break;
  }
  return directories.sort((left, right) =>
    publicSubmissionIdTimestamp(right.name) - publicSubmissionIdTimestamp(left.name) ||
    right.name.localeCompare(left.name)
  );
}

async function readPublicSubmission(submissionId) {
  if (!validPublicSubmissionId(submissionId)) {
    const error = new Error("Choose a valid public submission.");
    error.status = 400;
    throw error;
  }
  const submissionPath = `${PUBLIC_SUBMISSIONS_ROOT}/${submissionId}`;
  const items = await githubRequest(submissionPath, "GET");
  if (!Array.isArray(items)) {
    const error = new Error("That public submission is no longer available.");
    error.status = 404;
    throw error;
  }
  const metadataEntry = items.find((item) => item.type === "file" && item.name === "submission.json");
  const questionFiles = items.filter((item) =>
    item.type === "file" && item.name !== "submission.json" && /\.(?:pdf|jpe?g|png|webp)$/i.test(item.name)
  );
  if (!metadataEntry || questionFiles.length !== 1) {
    const error = new Error("This submission is incomplete or contains unexpected files.");
    error.status = 400;
    throw error;
  }
  const metadataFile = await githubRequest(`${submissionPath}/submission.json`, "GET");
  let metadata;
  try {
    metadata = JSON.parse(Buffer.from(metadataFile.content.replace(/\s/g, ""), "base64").toString("utf8"));
  } catch {
    const error = new Error("This submission has unreadable details.");
    error.status = 400;
    throw error;
  }
  const requiredFields = ["college", "level", "semester", "program"];
  if (!metadata || requiredFields.some((field) =>
    typeof metadata[field] !== "string" || !metadata[field].trim()
  ) || !["exam", "quiz"].includes(metadata.category) ||
      typeof metadata.fileName !== "string" || metadata.fileName !== questionFiles[0].name) {
    const error = new Error("This submission has invalid details.");
    error.status = 400;
    throw error;
  }
  validateFileName(metadata.fileName);
  const programPath = [metadata.college, metadata.level, metadata.semester, metadata.program].join("/");
  validatePath(programPath, 4);
  return {
    id: submissionId,
    submissionPath,
    items,
    file: questionFiles[0],
    metadata,
    programPath
  };
}

function invitePepper() {
  const value = process.env.CMS_INVITE_PEPPER;
  if (!value || value.length < 32) {
    throw new Error("CMS_INVITE_PEPPER must be set to a random value of at least 32 characters.");
  }
  return value;
}

function requireRole(session, role) {
  if (!session || (role === "admin" && session.role !== "admin")) {
    throw new Error(role === "admin" ? "Administrator sign-in is required." : "Redeem an invite code to upload.");
  }
  return session;
}

function validateFileName(fileName) {
  if (typeof fileName !== "string" || fileName.length > 180 ||
      !/^[^/\\\u0000-\u001f]+\.(?:pdf|jpe?g|png|webp)$/i.test(fileName) ||
      fileName === "." || fileName === "..") {
    const error = new Error("Choose a PDF or supported image file with a valid filename.");
    error.status = 400;
    throw error;
  }
}

function validFileSignature(fileName, content) {
  const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "pdf") {
    return content.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  if (extension === "jpg" || extension === "jpeg") {
    return content.length >= 3 &&
      content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
  }
  if (extension === "png") {
    return content.length >= 8 &&
      content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  return extension === "webp" && content.length >= 12 &&
    content.subarray(0, 4).toString("ascii") === "RIFF" &&
    content.subarray(8, 12).toString("ascii") === "WEBP";
}

function contentFolderPath(programPath, category) {
  validatePath(programPath, 4);
  if (category !== "exam" && category !== "quiz") {
    const error = new Error("Choose Exam or Quiz as the upload category.");
    error.status = 400;
    throw error;
  }
  return category === "quiz" ? `${programPath}/Quiz` : programPath;
}

function uploadEncryptionKey() {
  return Buffer.from(crypto.hkdfSync(
    "sha256",
    Buffer.from(sessionSecret(), "utf8"),
    Buffer.alloc(0),
    Buffer.from("scode-cms-upload-chunks-v1"),
    32
  ));
}

function makeUploadTicket(session, upload) {
  const payload = Buffer.from(JSON.stringify({
    ...upload,
    sessionNonce: session.nonce,
    expiresAt: Date.now() + 60 * 60 * 1000
  })).toString("base64url");
  return `${payload}.${hmac(sessionSecret(), payload)}`;
}

function makePublicUploadTicket(session, upload) {
  const payload = Buffer.from(JSON.stringify({
    ...upload,
    sessionNonce: session.nonce,
    expiresAt: Date.now() + 60 * 60 * 1000
  })).toString("base64url");
  return `${payload}.${hmac(sessionSecret(), payload)}`;
}

function readPublicUploadTicket(ticket, session) {
  if (typeof ticket !== "string") throw new Error("The upload session is missing. Start the upload again.");
  const parts = ticket.split(".");
  if (parts.length !== 2 || !safeEqual(parts[1], hmac(sessionSecret(), parts[0]))) {
    throw new Error("The upload session is invalid. Start the upload again.");
  }
  let data;
  try {
    data = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    throw new Error("The upload session is invalid. Start the upload again.");
  }
  const programSegments = typeof data.programPath === "string" ? data.programPath.split("/") : [];
  if (data.sessionNonce !== session.nonce || data.expiresAt <= Date.now() ||
      data.purpose !== "public-submission" ||
      typeof data.uploadId !== "string" || !/^[0-9a-f-]{36}$/.test(data.uploadId) ||
      !validPublicSubmissionId(data.submissionId) ||
      !Number.isInteger(data.fileSize) || data.fileSize < 5 || data.fileSize > MAX_UPLOAD_BYTES ||
      !["exam", "quiz"].includes(data.category) ||
      programSegments.length !== 4 || programSegments.some((segment) =>
        !segment || segment === "." || segment === ".." ||
        segment.trim() !== segment || /[\u0000-\u001f\\]/.test(segment)
      ) ||
      !Number.isInteger(data.chunkCount) ||
      data.chunkCount !== Math.ceil(data.fileSize / UPLOAD_CHUNK_BYTES)) {
    throw new Error("The upload session expired. Start the upload again.");
  }
  validateFileName(data.fileName);
  return data;
}

function readUploadTicket(ticket, session) {
  if (typeof ticket !== "string") throw new Error("The upload session is missing. Start the upload again.");
  const parts = ticket.split(".");
  if (parts.length !== 2 || !safeEqual(parts[1], hmac(sessionSecret(), parts[0]))) {
    throw new Error("The upload session is invalid. Start the upload again.");
  }
  let data;
  try {
    data = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    throw new Error("The upload session is invalid. Start the upload again.");
  }
  if (data.sessionNonce !== session.nonce || data.expiresAt <= Date.now() ||
      typeof data.uploadId !== "string" || !/^[0-9a-f-]{36}$/.test(data.uploadId) ||
      !Number.isInteger(data.fileSize) || data.fileSize < 5 || data.fileSize > MAX_UPLOAD_BYTES ||
      !["exam", "quiz"].includes(data.category) ||
      data.folderPath !== contentFolderPath(data.programPath, data.category) ||
      !Number.isInteger(data.chunkCount) ||
      data.chunkCount !== Math.ceil(data.fileSize / UPLOAD_CHUNK_BYTES)) {
    throw new Error("The upload session expired. Start the upload again.");
  }
  return data;
}

function encryptUploadChunk(upload, index, content) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", uploadEncryptionKey(), iv);
  cipher.setAAD(Buffer.from(`${upload.uploadId}:${index}:${upload.fileSize}`));
  const encrypted = Buffer.concat([cipher.update(content), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

async function storePublicUploadChunk(upload, index, content) {
  if (!globalThis.__scodePublicUploadChunkCache) {
    globalThis.__scodePublicUploadChunkCache = new Map();
  }
  const cache = globalThis.__scodePublicUploadChunkCache;
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
  const key = `${upload.uploadId}:${index}`;
  const cached = cache.get(key);
  if (cached) return cached.promise;
  if (cache.size >= 20000) {
    const error = new Error("Public uploads are temporarily busy. Please try again later.");
    error.status = 503;
    throw error;
  }
  const promise = (async () => {
    const encrypted = encryptUploadChunk(upload, index, content);
    const blob = await githubApiRequest(
      `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/git/blobs`,
      "POST",
      { content: encrypted.toString("base64"), encoding: "base64" }
    );
    return { index, sha: blob.sha };
  })();
  cache.set(key, { promise, expiresAt: now + 60 * 60 * 1000 });
  try {
    const result = await promise;
    cache.set(key, { promise: Promise.resolve(result), expiresAt: now + 60 * 60 * 1000 });
    return result;
  } catch (error) {
    cache.delete(key);
    throw error;
  }
}

function decryptUploadChunk(upload, index, encrypted) {
  if (encrypted.length < 28) throw new Error("A temporary upload chunk is incomplete.");
  const iv = encrypted.subarray(0, 12);
  const tag = encrypted.subarray(12, 28);
  const ciphertext = encrypted.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", uploadEncryptionKey(), iv);
  decipher.setAAD(Buffer.from(`${upload.uploadId}:${index}:${upload.fileSize}`));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function expectedChunkSize(upload, index) {
  if (index < upload.chunkCount - 1) return UPLOAD_CHUNK_BYTES;
  return upload.fileSize - UPLOAD_CHUNK_BYTES * (upload.chunkCount - 1);
}

async function validateUploadFolder(programPath, category, fileName) {
  const program = await githubRequest(programPath, "GET");
  if (!Array.isArray(program)) throw new Error("The selected Program folder no longer exists.");
  const folderPath = contentFolderPath(programPath, category);
  const quizEntry = category === "quiz"
    ? program.find((item) => item.name.toLowerCase() === "quiz")
    : null;
  if (quizEntry && quizEntry.type !== "dir") {
    throw new Error("The Quiz destination is not a folder.");
  }
  const folder = quizEntry || null;
  const files = folder ? await githubRequest(folderPath, "GET") : category === "quiz" ? [] : program;
  if (!Array.isArray(files)) throw new Error("The selected upload destination is not a folder.");
  if (files.some((item) => item.type === "file" && item.name.toLowerCase() === fileName.toLowerCase())) {
    const error = new Error("A file with this name already exists in the selected destination.");
    error.status = 409;
    throw error;
  }
}

async function handleAction(req, res, action) {
  const presentedSession = readSession(req);
  if (presentedSession?.sessionId && !(await activeSession(req))) {
    return respond(res, 401, { error: "This invited CMS session has expired or been revoked. Sign in again with a valid invite." });
  }
  if (req.method === "GET" && action === "session") {
    const session = await activeSession(req);
    return respond(res, 200, {
      role: session ? session.role : null,
      name: session && session.role === "contributor" ? session.contributorName || null : null
    });
  }

  if (req.method === "GET" && action === "github-ai-analytics") {
    requireRole(readSession(req), "admin");
    try {
      return respond(res, 200, await readGithubWorkflowAnalytics());
    } catch (error) {
      console.error("GitHub OCR analytics request failed:", error.message);
      return respond(res, error.status || 502, { error: error.message || "Could not load GitHub workflow analytics." });
    }
  }

  if (req.method === "GET" && action === "list-contributors") {
    requireRole(readSession(req), "admin");
    const { invites } = await readInvites();
    const contributors = invites.filter((invite) => invite.sessionId).map((invite) => {
      const expiresAt = Date.parse(invite.sessionExpiresAt);
      const status = invite.revokedAt
        ? "revoked"
        : Number.isFinite(expiresAt) && expiresAt > Date.now() ? "active" : "expired";
      return {
        id: invite.id,
        name: decryptContributorName(invite.encryptedName, invite.id),
        role: invite.role === "admin" ? "admin" : "contributor",
        createdAt: invite.usedAt,
        status
      };
    });
    return respond(res, 200, { contributors });
  }

  if (req.method === "GET" && action === "list-public-submissions") {
    requireRole(readSession(req), "admin");
    const rawPage = req.query && req.query.page !== undefined ? Number(req.query.page) : 0;
    if (!Number.isInteger(rawPage) || rawPage < 0 || rawPage > 100) {
      return respond(res, 400, { error: "The inbox page number is invalid." });
    }
    const directories = await listPublicSubmissionDirectories();
    const pageCount = Math.max(1, Math.ceil(directories.length / PUBLIC_SUBMISSION_PAGE_SIZE));
    if (rawPage >= pageCount) {
      return respond(res, 400, { error: "That inbox page no longer exists. Refresh the inbox." });
    }
    const pageDirectories = directories.slice(
      rawPage * PUBLIC_SUBMISSION_PAGE_SIZE,
      (rawPage + 1) * PUBLIC_SUBMISSION_PAGE_SIZE
    );
    const submissions = await mapWithConcurrency(pageDirectories, 5, async (entry) => {
      const submission = await readPublicSubmission(entry.name);
      const filePath = `${submission.submissionPath}/${submission.file.name}`;
      const rawPath = filePath.split("/").map(encodeURIComponent).join("/");
      return {
        id: submission.id,
        fileName: submission.file.name,
        fileUrl: `https://raw.githubusercontent.com/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/${encodeURIComponent(BRANCH)}/${rawPath}`,
        submittedAt: submission.metadata.submittedAt || null,
        college: submission.metadata.college,
        level: submission.metadata.level,
        semester: submission.metadata.semester,
        program: submission.metadata.program,
        category: submission.metadata.category
      };
    });
    return respond(res, 200, {
      submissions,
      page: rawPage,
      pageCount,
      total: directories.length
    });
  }

  if (req.method !== "POST") {
    return respond(res, 405, { error: "Use POST for this action." });
  }
  checkOrigin(req);
  const body = req.body && typeof req.body === "object" ? req.body : {};
  if (action === "bot-admin") {
    requireRole(readSession(req), "admin");
    if (typeof body.botAction !== "string" || !BOT_ADMIN_ACTIONS.has(body.botAction)) {
      return respond(res, 400, { error: "Choose a valid bot administration action." });
    }
    const endpoint = process.env.BOT_WORKER_ADMIN_URL;
    const bridgeSecret = process.env.BOT_ADMIN_API_SECRET;
    if (!endpoint || !bridgeSecret || bridgeSecret.length < 16) {
      return respond(res, 503, { error: "Bot administration is not connected. Configure its Worker URL and secure bridge secret." });
    }
    let workerUrl;
    try {
      workerUrl = new URL(endpoint);
    } catch {
      return respond(res, 503, { error: "BOT_WORKER_ADMIN_URL must be a valid HTTPS URL." });
    }
    if ((workerUrl.protocol !== "https:" &&
        !(workerUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(workerUrl.hostname))) ||
        workerUrl.username || workerUrl.password || workerUrl.search || workerUrl.hash) {
      return respond(res, 503, { error: "BOT_WORKER_ADMIN_URL must use HTTPS outside local development." });
    }
    let workerResponse;
    try {
      workerResponse = await fetch(workerUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-scode-admin-secret": bridgeSecret
        },
        body: JSON.stringify({
          action: body.botAction,
          payload: body.payload && typeof body.payload === "object" ? body.payload : {}
        })
      });
    } catch (error) {
      console.error("Bot admin Worker request failed:", error);
      return respond(res, 502, { error: "Could not reach the bot administration service." });
    }
    let workerBody;
    try {
      workerBody = await workerResponse.json();
    } catch {
      return respond(res, 502, { error: "The bot administration service returned an unreadable response." });
    }
    return respond(res, workerResponse.status, workerBody);
  }


  if (action === "dispatch-ocr-workflow") {
    requireRole(readSession(req), "admin");
    const workflow = body.mode === "retry" ? "ai-ocr-retry.yml" :
      body.mode === "new" ? "ai-ocr-index.yml" : null;
    if (!workflow) return respond(res, 400, { error: "Choose new OCR or retry failed OCR." });
    const repoPath = `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}`;
    try {
      await githubApiRequest(
        `${repoPath}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
        "POST",
        { ref: BRANCH }
      );
      return respond(res, 202, {
        queued: true,
        workflow,
        message: workflow === "ai-ocr-index.yml"
          ? "A batch for up to 20 new or changed PDFs has been queued."
          : "A retry batch for up to 20 failed PDFs has been queued."
      });
    } catch (error) {
      console.error("GitHub OCR workflow dispatch failed:", error.message);
      return respond(res, error.status || 502, {
        error: error.status === 404
          ? "GitHub could not find this workflow. Restore the OCR workflow files to main before starting a batch."
          : error.message || "Could not start the OCR workflow."
      });
    }
  }

  if (action === "admin-login") {
    const password = process.env.CMS_ADMIN_PASSWORD;
    if (!password) throw new Error("The site administrator must configure CMS_ADMIN_PASSWORD on the hosting service.");
    if (typeof body.password !== "string" || !safeEqual(body.password, password)) {
      return respond(res, 401, { error: "Administrator password is incorrect." });
    }
    setSession(res, "admin");
    return respond(res, 200, { role: "admin" });
  }

  if (action === "logout") {
    clearSession(res);
    return respond(res, 200, { ok: true });
  }

  if (action === "create-invite") {
    requireRole(readSession(req), "admin");
    const role = body.role === undefined || body.role === "contributor" ? "contributor" : body.role;
    if (!["contributor", "admin"].includes(role)) {
      return respond(res, 400, { error: "Choose Upload contributor or Full CMS administrator." });
    }
    const pepper = invitePepper();
    const { invites, sha, contributorsRevokedBefore } = await readInvites();
    const now = new Date();
    const code = crypto.randomBytes(24).toString("base64url");
    invites.push({
      id: crypto.randomUUID(),
      hash: hmac(pepper, code),
      role,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString(),
      usedAt: null
    });
    await writeInvites(invites, sha, contributorsRevokedBefore);
    return respond(res, 201, { code, expiresAt: invites[invites.length - 1].expiresAt });
  }

  if (action === "redeem-invite") {
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!/^[A-Za-z0-9_-]{32}$/.test(code)) {
      return respond(res, 400, { error: "Enter a valid invite code." });
    }
    const contributorName = normalizeContributorName(body.name);
    const pepper = invitePepper();
    const { invites, sha, contributorsRevokedBefore } = await readInvites();
    const codeHash = hmac(pepper, code);
    const invite = invites.find((item) => safeEqual(item.hash, codeHash));
    if (!invite || invite.usedAt || Date.parse(invite.expiresAt) <= Date.now()) {
      return respond(res, 401, { error: "That invite code is invalid, expired, or already used." });
    }
    invite.id = invite.id || crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    invite.sessionId = sessionId;
    invite.encryptedName = encryptContributorName(contributorName, invite.id);
    invite.sessionExpiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000).toISOString();
    invite.revokedAt = null;
    invite.usedAt = new Date().toISOString();
    await writeInvites(invites, sha, contributorsRevokedBefore);
    const role = invite.role === "admin" ? "admin" : "contributor";
    setSession(res, role, sessionId);
    return respond(res, 200, { role, name: contributorName });
  }

  if (action === "revoke-contributor") {
    requireRole(readSession(req), "admin");
    const id = typeof body.id === "string" ? body.id : "";
    const { invites, sha, contributorsRevokedBefore } = await readInvites();
    const invite = invites.find((item) => item.id === id && item.sessionId);
    if (!invite) return respond(res, 404, { error: "The contributor session was not found." });
    if (!invite.revokedAt) {
      invite.revokedAt = new Date().toISOString();
      await writeInvites(invites, sha, contributorsRevokedBefore);
    }
    return respond(res, 200, { ok: true });
  }

  if (action === "delete-contributor") {
    requireRole(readSession(req), "admin");
    const id = typeof body.id === "string" ? body.id : "";
    const { invites, sha, contributorsRevokedBefore } = await readInvites();
    const remaining = invites.filter((invite) => invite.id !== id || !invite.sessionId);
    if (remaining.length === invites.length) {
      return respond(res, 404, { error: "The contributor session was not found." });
    }
    await writeInvites(remaining, sha, contributorsRevokedBefore);
    return respond(res, 200, { ok: true });
  }

  if (action === "clear-contributors") {
    requireRole(readSession(req), "admin");
    const { invites, sha } = await readInvites();
    const clearedCount = invites.length;
    await writeInvites([], sha, new Date().toISOString());
    return respond(res, 200, { clearedCount });
  }

  if (action === "approve-public-submission") {
    requireRole(readSession(req), "admin");
    const submission = await readPublicSubmission(body.submissionId);
    const programPath = body.programPath;
    validatePath(programPath, 4);
    const category = body.category;
    if (!["exam", "quiz"].includes(category)) {
      return respond(res, 400, { error: "Choose Exam or Quiz as the destination category." });
    }
    const newFileName = typeof body.newFileName === "string" ? body.newFileName.trim() : "";
    validateFileName(newFileName);
    if (newFileName.split(".").pop().toLowerCase() !== submission.file.name.split(".").pop().toLowerCase()) {
      return respond(res, 400, { error: "Keep the submitted file's extension when renaming it." });
    }
    const destinationFolder = contentFolderPath(programPath, category);
    await validateUploadFolder(programPath, category, newFileName);
    if (typeof submission.file.sha !== "string" || !/^[a-f0-9]{40}$/i.test(submission.file.sha)) {
      throw new Error("The submitted file has an invalid GitHub object ID.");
    }
    const destinationPath = `${destinationFolder}/${newFileName}`;
    const entries = [
      { path: `${submission.submissionPath}/${submission.file.name}`, mode: "100644", type: "blob", sha: null },
      { path: `${submission.submissionPath}/submission.json`, mode: "100644", type: "blob", sha: null },
      { path: destinationPath, mode: "100644", type: "blob", sha: submission.file.sha }
    ];
    const commit = await commitGitTree(
      `Approve public past question: ${submission.file.name}`,
      entries
    );
    return respond(res, 200, {
      submissionId: submission.id,
      fileName: newFileName,
      destinationPath,
      commit: commit.sha
    });
  }

  if (action === "reject-public-submission") {
    requireRole(readSession(req), "admin");
    const submission = await readPublicSubmission(body.submissionId);
    const entries = submission.items
      .filter((item) => item.type === "file")
      .map((item) => ({
        path: `${submission.submissionPath}/${item.name}`,
        mode: "100644",
        type: "blob",
        sha: null
      }));
    const commit = await commitGitTree(
      `Reject public past question submission: ${submission.id}`,
      entries
    );
    return respond(res, 200, { submissionId: submission.id, commit: commit.sha });
  }

  if (action === "create-folder") {
    requireRole(readSession(req), "admin");
    const parentPath = typeof body.parentPath === "string" ? body.parentPath : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const parentSegments = parentPath ? validatePath(parentPath, parentPath.split("/").length) : [];
    if (parentSegments.length >= 4 || !name || name === "." || name === ".." ||
        /[\/\\\u0000-\u001f]/.test(name)) {
      return respond(res, 400, { error: "Enter a valid new folder name under a selected parent." });
    }
    const siblings = await githubRequest(parentPath, "GET");
    if (!Array.isArray(siblings)) return respond(res, 400, { error: "The selected parent is not a folder." });
    if (siblings.some((item) => item.type === "dir" && item.name.toLowerCase() === name.toLowerCase())) {
      return respond(res, 409, { error: "A folder with this name already exists here." });
    }
    const folderPath = [parentPath, name].filter(Boolean).join("/");
    const placeholderPath = `${folderPath}/.gitkeep`;
    const bodyForGitHub = {
      message: `Add folder: ${folderPath}`,
      content: Buffer.from("# folder placeholder\n").toString("base64"),
      branch: BRANCH
    };
    await githubRequest(placeholderPath, "PUT", bodyForGitHub);
    return respond(res, 201, { path: folderPath });
  }

  if (action === "file-permissions") {
    const session = requireRole(await activeSession(req), "contributor");
    const programPath = body.programPath;
    const folderPath = contentFolderPath(programPath, body.category || "exam");
    if (session.role === "admin") {
      return respond(res, 200, { isAdmin: true, renameableNames: [] });
    }
    const { files } = await readFileOwners();
    const prefix = `${folderPath}/`;
    const renameableNames = files
      .filter((entry) => entry.ownerNonce === session.nonce && entry.path.startsWith(prefix))
      .map((entry) => entry.path.slice(prefix.length));
    return respond(res, 200, { isAdmin: false, renameableNames });
  }

  if (action === "rename-file" || action === "rename-pdf") {
    const session = requireRole(await activeSession(req), "contributor");
    const programPath = body.programPath;
    const folderPath = contentFolderPath(programPath, body.category || "exam");
    validateFileName(body.oldName);
    validateFileName(body.newName);
    if (body.oldName.split(".").pop().toLowerCase() !== body.newName.split(".").pop().toLowerCase()) {
      return respond(res, 400, { error: "Keep the file's current extension when renaming." });
    }
    if (body.oldName === body.newName) {
      return respond(res, 400, { error: "Choose a different filename." });
    }
    const sourcePath = `${folderPath}/${body.oldName}`;
    const targetPath = `${folderPath}/${body.newName}`;
    const program = await githubRequest(folderPath, "GET");
    if (!Array.isArray(program)) return respond(res, 400, { error: "The selected Program folder no longer exists." });
    if (!program.some((item) => item.type === "file" && item.name === body.oldName)) {
      return respond(res, 404, { error: "The file to rename no longer exists." });
    }
    if (program.some((item) =>
      item.type === "file" && item.name.toLowerCase() === body.newName.toLowerCase() && item.name !== body.oldName
    )) {
      return respond(res, 409, { error: "A file with that name already exists in this destination." });
    }
    const file = await githubRequest(sourcePath, "GET");
    if (file.type !== "file" || typeof file.sha !== "string") {
      return respond(res, 404, { error: "The file to rename no longer exists." });
    }
    const { files } = await readFileOwners();
    const ownerIndex = files.findIndex((entry) => entry.path === sourcePath);
    if (session.role !== "admin" &&
        (ownerIndex < 0 || files[ownerIndex].ownerNonce !== session.nonce)) {
      return respond(res, 403, { error: "You can rename only PDFs you uploaded. Ask an administrator for help." });
    }
    const entries = [
      { path: sourcePath, mode: "100644", type: "blob", sha: null },
      { path: targetPath, mode: "100644", type: "blob", sha: file.sha }
    ];
    if (ownerIndex >= 0) {
      files[ownerIndex].path = targetPath;
      entries.push(await ownerManifestEntry(files));
    }
    if (session.role !== "admin") {
      requireRole(await activeSession(req), "contributor");
    }
    const commit = await commitGitTree(`Rename past question: ${body.oldName} to ${body.newName}`, entries);
    return respond(res, 200, { oldName: body.oldName, newName: body.newName, commit: commit.sha });
  }

  if (action === "delete-file" || action === "delete-pdf") {
    requireRole(readSession(req), "admin");
    const programPath = body.programPath;
    const folderPath = contentFolderPath(programPath, body.category || "exam");
    validateFileName(body.fileName);
    const path = `${folderPath}/${body.fileName}`;
    const file = await githubRequest(path, "GET");
    if (file.type !== "file" || typeof file.sha !== "string") {
      return respond(res, 404, { error: "The file to delete no longer exists." });
    }
    const { files } = await readFileOwners();
    const remainingFiles = files.filter((entry) => entry.path !== path);
    const entries = [{ path, mode: "100644", type: "blob", sha: null }];
    if (remainingFiles.length !== files.length) {
      entries.push(await ownerManifestEntry(remainingFiles));
    }
    const commit = await commitGitTree(`Delete past question: ${body.fileName}`, entries);
    return respond(res, 200, { fileName: body.fileName, commit: commit.sha });
  }

  if (action === "public-upload-start") {
    checkPublicUploadOrigin(req);
    if (typeof body.website === "string" && body.website.trim()) {
      return respond(res, 400, { error: "The upload request could not be accepted." });
    }
    const programPath = body.programPath;
    validatePath(programPath, 4);
    const category = body.category;
    if (!["exam", "quiz"].includes(category)) {
      return respond(res, 400, { error: "Choose Exam or Quiz as the upload category." });
    }
    validateFileName(body.fileName);
    if (!Number.isInteger(body.fileSize) || body.fileSize < 5 || body.fileSize > MAX_UPLOAD_BYTES) {
      return respond(res, 413, { error: "Each uploaded file must be 10 MB or smaller." });
    }
    checkPublicUploadRateLimit(req);
    const program = await githubRequest(programPath, "GET");
    if (!Array.isArray(program)) throw new Error("The selected Program folder no longer exists.");
    const session = readPublicUploadSession(req) || setPublicUploadSession(res);
    const fileSize = body.fileSize;
    const chunkCount = Math.ceil(fileSize / UPLOAD_CHUNK_BYTES);
    const ticket = makePublicUploadTicket(session, {
      purpose: "public-submission",
      uploadId: crypto.randomUUID(),
      submissionId: `${Date.now()}-${crypto.randomUUID()}`,
      programPath,
      category,
      fileName: body.fileName,
      fileSize,
      chunkCount
    });
    return respond(res, 200, { ticket, chunkBytes: UPLOAD_CHUNK_BYTES, chunkCount });
  }

  if (action === "public-upload-chunk") {
    checkPublicUploadOrigin(req);
    const session = readPublicUploadSession(req);
    if (!session) {
      const error = new Error("The public upload session expired. Start the upload again.");
      error.status = 401;
      throw error;
    }
    const upload = readPublicUploadTicket(body.ticket, session);
    const index = body.index;
    if (!Number.isInteger(index) || index < 0 || index >= upload.chunkCount) {
      return respond(res, 400, { error: "The upload chunk number is invalid." });
    }
    if (typeof body.content !== "string" ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.content)) {
      return respond(res, 400, { error: "The upload chunk could not be read." });
    }
    const content = Buffer.from(body.content, "base64");
    if (content.length !== expectedChunkSize(upload, index)) {
      return respond(res, 400, { error: "The upload chunk has an unexpected size." });
    }
    const chunk = await storePublicUploadChunk(upload, index, content);
    return respond(res, 201, chunk);
  }

  if (action === "public-upload-finish") {
    checkPublicUploadOrigin(req);
    const session = readPublicUploadSession(req);
    if (!session) {
      const error = new Error("The public upload session expired. Start the upload again.");
      error.status = 401;
      throw error;
    }
    const upload = readPublicUploadTicket(body.ticket, session);
    if (!Array.isArray(body.chunks) || body.chunks.length !== upload.chunkCount ||
        body.chunks.some((chunk, index) =>
          !chunk || chunk.index !== index || typeof chunk.sha !== "string" || !/^[a-f0-9]{40}$/i.test(chunk.sha)
        )) {
      return respond(res, 400, { error: "The uploaded chunks are incomplete or invalid." });
    }
    const contentChunks = await Promise.all(body.chunks.map(async (chunk, index) => {
      const blob = await githubApiRequest(
        `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/git/blobs/${chunk.sha}`,
        "GET"
      );
      if (blob.encoding !== "base64" || typeof blob.content !== "string") {
        throw new Error("GitHub returned an invalid temporary upload chunk.");
      }
      const encrypted = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
      const content = decryptUploadChunk(upload, index, encrypted);
      if (content.length !== expectedChunkSize(upload, index)) {
        throw new Error("A temporary upload chunk has an unexpected size.");
      }
      return content;
    }));
    const content = Buffer.concat(contentChunks, upload.fileSize);
    if (content.length !== upload.fileSize || !validFileSignature(upload.fileName, content)) {
      return respond(res, 400, { error: "The file content does not match its PDF or image filename." });
    }
    const submissionPath = `${PUBLIC_SUBMISSIONS_ROOT}/${upload.submissionId}`;
    const filePath = `${submissionPath}/${upload.fileName}`;
    try {
      const existingSubmission = await githubRequest(submissionPath, "GET");
      if (Array.isArray(existingSubmission) && existingSubmission.length) {
        return respond(res, 409, { error: "This submission has already been received." });
      }
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    const segments = upload.programPath.split("/");
    const metadata = {
      submittedAt: new Date().toISOString(),
      college: segments[0],
      level: segments[1],
      semester: segments[2],
      program: segments[3],
      category: upload.category,
      fileName: upload.fileName
    };
    const fileBlob = await createGitBlob(content);
    const metadataBlob = await createGitBlob(JSON.stringify(metadata, null, 2));
    const commit = await commitGitTree(`Public past question submission: ${upload.submissionId}`, [
      { path: filePath, mode: "100644", type: "blob", sha: fileBlob.sha },
      { path: `${submissionPath}/submission.json`, mode: "100644", type: "blob", sha: metadataBlob.sha }
    ]);
    return respond(res, 201, {
      submissionId: upload.submissionId,
      fileName: upload.fileName,
      commit: commit.sha,
      published: false
    });
  }

  if (action === "upload-start") {
    const session = requireRole(await activeSession(req), "contributor");
    const programPath = body.programPath;
    const folderPath = contentFolderPath(programPath, body.category);
    validateFileName(body.fileName);
    if (!Number.isInteger(body.fileSize) || body.fileSize < 5 || body.fileSize > MAX_UPLOAD_BYTES) {
      return respond(res, 413, { error: "Each uploaded file must be 10 MB or smaller." });
    }
    await validateUploadFolder(programPath, body.category, body.fileName);
    const fileSize = body.fileSize;
    const chunkCount = Math.ceil(fileSize / UPLOAD_CHUNK_BYTES);
    const uploadId = crypto.randomUUID();
    const ticket = makeUploadTicket(session, {
      uploadId,
      programPath,
      category: body.category,
      folderPath,
      fileName: body.fileName,
      fileSize,
      chunkCount
    });
    return respond(res, 200, { ticket, chunkBytes: UPLOAD_CHUNK_BYTES, chunkCount });
  }

  if (action === "upload-chunk") {
    const session = requireRole(await activeSession(req), "contributor");
    const upload = readUploadTicket(body.ticket, session);
    const index = body.index;
    if (!Number.isInteger(index) || index < 0 || index >= upload.chunkCount) {
      return respond(res, 400, { error: "The upload chunk number is invalid." });
    }
    if (typeof body.content !== "string" ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.content)) {
      return respond(res, 400, { error: "The upload chunk could not be read." });
    }
    const content = Buffer.from(body.content, "base64");
    if (content.length !== expectedChunkSize(upload, index)) {
      return respond(res, 400, { error: "The upload chunk has an unexpected size." });
    }
    const encrypted = encryptUploadChunk(upload, index, content);
    const blob = await githubApiRequest(
      `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/git/blobs`,
      "POST",
      { content: encrypted.toString("base64"), encoding: "base64" }
    );
    return respond(res, 201, { index, sha: blob.sha });
  }

  if (action === "upload-finish") {
    const session = requireRole(await activeSession(req), "contributor");
    const upload = readUploadTicket(body.ticket, session);
    if (!Array.isArray(body.chunks) || body.chunks.length !== upload.chunkCount ||
        body.chunks.some((chunk, index) =>
          !chunk || chunk.index !== index || typeof chunk.sha !== "string" || !/^[a-f0-9]{40}$/i.test(chunk.sha)
        )) {
      return respond(res, 400, { error: "The uploaded chunks are incomplete or invalid." });
    }
    const contentChunks = await Promise.all(body.chunks.map(async (chunk, index) => {
      const blob = await githubApiRequest(
        `/repos/${encodeURIComponent(OWNER)}/${encodeURIComponent(REPOSITORY)}/git/blobs/${chunk.sha}`,
        "GET"
      );
      if (blob.encoding !== "base64" || typeof blob.content !== "string") {
        throw new Error("GitHub returned an invalid temporary upload chunk.");
      }
      const encrypted = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
      const content = decryptUploadChunk(upload, index, encrypted);
      if (content.length !== expectedChunkSize(upload, index)) {
        throw new Error("A temporary upload chunk has an unexpected size.");
      }
      return content;
    }));
    const content = Buffer.concat(contentChunks, upload.fileSize);
    if (content.length !== upload.fileSize || !validFileSignature(upload.fileName, content)) {
      return respond(res, 400, { error: "The file content does not match its PDF or image filename." });
    }
    await validateUploadFolder(upload.programPath, upload.category, upload.fileName);
    const path = `${upload.folderPath}/${upload.fileName}`;
    const { files } = await readFileOwners();
    if (files.some((entry) => entry.path === path)) {
      return respond(res, 409, { error: "Ownership data already exists for a file with this name." });
    }
    const pdfBlob = await createGitBlob(content);
    files.push({ path, ownerNonce: session.nonce });
    const entries = [
      { path, mode: "100644", type: "blob", sha: pdfBlob.sha },
      await ownerManifestEntry(files)
    ];
    requireRole(await activeSession(req), "contributor");
    const commit = await commitGitTree(`Upload past question: ${upload.fileName}`, entries);
    return respond(res, 201, { fileName: upload.fileName, commit: commit.sha });
  }

  return respond(res, 404, { error: "Unknown CMS action." });
}

module.exports = async function cmsHandler(req, res) {
  try {
    if (req.method === "POST") {
      const contentLength = Number(req.headers["content-length"] || 0);
      if (contentLength > 4.2 * 1024 * 1024) {
        return respond(res, 413, { error: "The upload request is too large. Retry using the CMS uploader." });
      }
    }
    return await handleAction(req, res, req.query && req.query.action);
  } catch (error) {
    const status = error.status || (error.message.includes("Administrator sign-in") ||
      error.message.includes("Redeem an invite") ? 401 : 500);
    return respond(res, status, { error: error.message || "The CMS request failed." });
  }
};
