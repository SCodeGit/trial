"use strict";

const path = require("node:path");
const http = require("node:http");
const fs = require("node:fs");

const port = Number(process.env.PORT || 3000);
if (!process.env.CMS_SITE_ORIGIN) {
  process.env.CMS_SITE_ORIGIN = `http://127.0.0.1:${port}`;
}

const cmsHandler = require("./api/cms");
const aiHandler = require("./api/ai");
const root = path.resolve(__dirname);
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4.2 * 1024 * 1024) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  if (!size) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function serveFile(request, response, pathname) {
  const relative = decodeURIComponent(pathname).replace(/^[/\\]+/, "");
  const requested = path.resolve(root, relative || "index.html");
  if (requested !== root && !requested.startsWith(`${root}${path.sep}`)) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  let file = requested;
  try {
    const info = await fs.promises.stat(file);
    if (info.isDirectory()) file = path.join(file, "index.html");
  } catch {
    response.writeHead(404).end("Not found");
    return;
  }
  try {
    const content = await fs.promises.readFile(file);
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(file).toLowerCase()] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch {
    response.writeHead(404).end("Not found");
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "127.0.0.1"}`);
  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }
  const handler = url.pathname === "/api/cms"
    ? cmsHandler
    : url.pathname === "/api/ai" ? aiHandler : null;
  if (handler) {
    request.query = Object.fromEntries(url.searchParams.entries());
    if (request.method === "POST") {
      try {
        request.body = await readJson(request);
      } catch (error) {
        response.statusCode = error.message === "Request body is too large." ? 413 : 400;
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.end(JSON.stringify({ error: error.message === "Request body is too large." ? error.message : "The request body must be valid JSON." }));
        return;
      }
    }
    await handler(request, response);
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD, OPTIONS" }).end("Method not allowed");
    return;
  }
  await serveFile(request, response, url.pathname === "/cms" ? "/cms.html" : url.pathname);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`SCode local site: http://127.0.0.1:${port}/`);
});
