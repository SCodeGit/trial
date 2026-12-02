"use strict";

const crypto = require("node:crypto");

const OWNER = process.env.CMS_GITHUB_OWNER || "SCodeGit";
const REPOSITORY = process.env.CMS_GITHUB_REPOSITORY || "trial";
const BRANCH = process.env.CMS_GITHUB_BRANCH || "main";
const INVITE_FILE = ".cms-invites.json";
const SESSION_COOKIE = "scode_cms_session";
const SESSION_MAX_AGE = 14 * 24 * 60 * 60;
const ADMIN_MAX_AGE = 8 * 60 * 60;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;
const GITHUB_API = "https://api.github.com";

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

function makeSession(role, maxAge) {
  const expiresAt = Date.now() + maxAge * 1000;
  const payload = Buffer.from(JSON.stringify({
    role,
    expiresAt,
    nonce: crypto.randomBytes(16).toString("base64url")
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

function setSession(res, role) {
  const maxAge = role === "admin" ? ADMIN_MAX_AGE : SESSION_MAX_AGE;
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${makeSession(role, maxAge)}; Path=/api/cms; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`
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

async function readInvites() {
  try {
    const file = await githubRequest(INVITE_FILE, "GET");
    const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
    const data = JSON.parse(content);
    if (!data || !Array.isArray(data.invites)) throw new Error("Invite data in GitHub is invalid.");
    return { invites: data.invites, sha: file.sha };
  } catch (error) {
    if (error.status === 404) return { invites: [], sha: null };
    throw error;
  }
}

async function writeInvites(invites, sha) {
  const body = {
    message: "Update CMS invite access",
    content: Buffer.from(JSON.stringify({ invites }, null, 2)).toString("base64"),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  return githubRequest(INVITE_FILE, "PUT", body);
}

function validatePath(path, expectedSegments) {
  if (typeof path !== "string") throw new Error("Choose a destination folder.");
  const segments = path.split("/");
  if (segments.length !== expectedSegments || segments.some((segment) =>
    !segment || segment === "." || segment === ".." ||
    segment.trim() !== segment || /[\u0000-\u001f\\]/.test(segment)
  )) {
    throw new Error("The selected GitHub folder path is invalid.");
  }
  return segments;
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
      !/^[^/\\\u0000-\u001f]+\.pdf$/i.test(fileName) ||
      fileName === "." || fileName === "..") {
    throw new Error("Choose a PDF file with a valid filename.");
  }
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
      !Number.isInteger(data.fileSize) || data.fileSize < 5 || data.fileSize > MAX_PDF_BYTES ||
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

async function validateProgramFolder(path, fileName) {
  const program = await githubRequest(path, "GET");
  if (!Array.isArray(program)) throw new Error("The selected Program folder no longer exists.");
  if (program.some((item) => item.type === "file" && item.name.toLowerCase() === fileName.toLowerCase())) {
    const error = new Error("A file with this name already exists in the selected Program.");
    error.status = 409;
    throw error;
  }
}

async function handleAction(req, res, action) {
  if (req.method === "GET" && action === "session") {
    const session = readSession(req);
    return respond(res, 200, { role: session ? session.role : null });
  }

  if (req.method !== "POST") {
    return respond(res, 405, { error: "Use POST for this action." });
  }
  checkOrigin(req);
  const body = req.body && typeof req.body === "object" ? req.body : {};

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
    const pepper = invitePepper();
    const { invites, sha } = await readInvites();
    const now = new Date();
    const code = crypto.randomBytes(24).toString("base64url");
    invites.push({
      hash: hmac(pepper, code),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 48 * 60 * 60 * 1000).toISOString(),
      usedAt: null
    });
    await writeInvites(invites, sha);
    return respond(res, 201, { code, expiresAt: invites[invites.length - 1].expiresAt });
  }

  if (action === "redeem-invite") {
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!/^[A-Za-z0-9_-]{32}$/.test(code)) {
      return respond(res, 400, { error: "Enter a valid invite code." });
    }
    const pepper = invitePepper();
    const { invites, sha } = await readInvites();
    const codeHash = hmac(pepper, code);
    const invite = invites.find((item) => safeEqual(item.hash, codeHash));
    if (!invite || invite.usedAt || Date.parse(invite.expiresAt) <= Date.now()) {
      return respond(res, 401, { error: "That invite code is invalid, expired, or already used." });
    }
    invite.usedAt = new Date().toISOString();
    await writeInvites(invites, sha);
    setSession(res, "contributor");
    return respond(res, 200, { role: "contributor" });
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

  if (action === "upload-start") {
    const session = requireRole(readSession(req), "contributor");
    const programPath = body.programPath;
    validatePath(programPath, 4);
    validateFileName(body.fileName);
    if (!Number.isInteger(body.fileSize) || body.fileSize < 5 || body.fileSize > MAX_PDF_BYTES) {
      return respond(res, 413, { error: "PDF files must be 10 MB or smaller." });
    }
    await validateProgramFolder(programPath, body.fileName);
    const fileSize = body.fileSize;
    const chunkCount = Math.ceil(fileSize / UPLOAD_CHUNK_BYTES);
    const uploadId = crypto.randomUUID();
    const ticket = makeUploadTicket(session, {
      uploadId,
      programPath,
      fileName: body.fileName,
      fileSize,
      chunkCount
    });
    return respond(res, 200, { ticket, chunkBytes: UPLOAD_CHUNK_BYTES, chunkCount });
  }

  if (action === "upload-chunk") {
    const session = requireRole(readSession(req), "contributor");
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
    const session = requireRole(readSession(req), "contributor");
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
    if (content.length !== upload.fileSize || content.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return respond(res, 400, { error: "The selected file is not a complete PDF." });
    }
    await validateProgramFolder(upload.programPath, upload.fileName);
    const uploaded = await githubRequest(`${upload.programPath}/${upload.fileName}`, "PUT", {
      message: `Upload past question: ${upload.fileName}`,
      content: content.toString("base64"),
      branch: BRANCH
    });
    return respond(res, 201, { fileName: upload.fileName, commit: uploaded.commit.sha });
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
