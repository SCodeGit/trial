"use strict";

const assert = require("node:assert/strict");
const { after, test } = require("node:test");

process.env.CMS_SITE_ORIGIN = "https://site.example";
process.env.CMS_SESSION_SECRET = "test-session-secret-with-at-least-32-characters";
process.env.CMS_ADMIN_PASSWORD = "test-admin-password";
process.env.GITHUB_TOKEN = "test-github-token";
process.env.CMS_INVITE_PEPPER = "test-invite-pepper-with-at-least-32-characters";

const cmsHandler = require("../api/cms");
const originalFetch = global.fetch;

function makeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = value; }
  };
}

function request(method, action, body, cookie) {
  return {
    method,
    query: { action },
    headers: {
      origin: "https://site.example",
      host: "site.example",
      ...(cookie ? { cookie } : {})
    },
    ...(method === "POST" ? { body } : {})
  };
}

async function adminCookie() {
  const response = makeResponse();
  await cmsHandler(request("POST", "admin-login", { password: process.env.CMS_ADMIN_PASSWORD }), response);
  assert.equal(response.statusCode, 200);
  return response.headers["Set-Cookie"].split(";")[0];
}

after(() => { global.fetch = originalFetch; });

test("OCR analytics and workflow dispatch require an administrator", async () => {
  let githubCalls = 0;
  global.fetch = async () => {
    githubCalls += 1;
    throw new Error("GitHub should not be called without admin access.");
  };

  const analytics = makeResponse();
  await cmsHandler(request("GET", "github-ai-analytics"), analytics);
  assert.equal(analytics.statusCode, 401);

  const dispatch = makeResponse();
  await cmsHandler(request("POST", "dispatch-ocr-workflow", { mode: "new" }), dispatch);
  assert.equal(dispatch.statusCode, 401);
  assert.equal(githubCalls, 0);
});

test("OCR analytics reports repository cache coverage and recent workflow runs", async () => {
  const pdfSha = "a".repeat(40);
  const githubResponse = (status, value) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => value === null ? "" : JSON.stringify(value)
  });
  global.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/git/trees/main")) {
      return githubResponse(200, { truncated: false, tree: [
        { path: "College/Paper.pdf", type: "blob", sha: pdfSha },
        { path: `.ai-cache/${pdfSha}.json`, type: "blob", sha: "b".repeat(40) },
        { path: "Other/Pending.pdf", type: "blob", sha: "c".repeat(40) }
      ] });
    }
    if (path.endsWith("/contents/.ai-cache/failures.json")) {
      return githubResponse(404, { message: "Not Found" });
    }
    if (path.endsWith("/actions/workflows")) {
      return githubResponse(200, { workflows: [{
        id: 7,
        name: "Index past-question PDFs",
        path: ".github/workflows/ai-ocr-index.yml",
        state: "active",
        html_url: "https://github.com/SCodeGit/trial/actions/workflows/ai-ocr-index.yml"
      }] });
    }
    if (path.endsWith("/actions/workflows/ai-ocr-retry.yml")) {
      return githubResponse(404, { message: "Not Found" });
    }
    if (path.endsWith("/actions/workflows/7/runs")) {
      return githubResponse(200, { workflow_runs: [{
        id: 11,
        run_number: 3,
        status: "completed",
        conclusion: "success",
        event: "schedule",
        created_at: "2026-12-30T00:00:00Z",
        run_started_at: "2026-12-30T00:00:02Z",
        updated_at: "2026-12-30T00:02:02Z",
        html_url: "https://github.com/SCodeGit/trial/actions/runs/11"
      }] });
    }
    if (path.endsWith("/actions/runs/11/jobs")) {
      return githubResponse(200, { jobs: [] });
    }
    throw new Error(`Unexpected GitHub request: ${url}`);
  };

  const cookie = await adminCookie();
  const response = makeResponse();
  await cmsHandler(request("GET", "github-ai-analytics", undefined, cookie), response);
  assert.equal(response.statusCode, 200);
  const analytics = JSON.parse(response.body);
  assert.equal(analytics.ocr.totalPdfs, 2);
  assert.equal(analytics.ocr.cachedPdfs, 1);
  assert.equal(analytics.ocr.uncachedPdfs, 1);
  assert.equal(analytics.ocr.cachePercent, 50);
  assert.equal(analytics.workflows[0].runs[0].conclusion, "success");
});

test("OCR dispatch accepts only the two configured workflows", async () => {
  const paths = [];
  global.fetch = async (url, options) => {
    paths.push(new URL(url).pathname);
    assert.deepEqual(JSON.parse(options.body), { ref: "main" });
    return { ok: true, status: 204, text: async () => "" };
  };
  const cookie = await adminCookie();

  const valid = makeResponse();
  await cmsHandler(request("POST", "dispatch-ocr-workflow", { mode: "retry" }, cookie), valid);
  assert.equal(valid.statusCode, 202);
  assert.match(paths[0], /actions\/workflows\/ai-ocr-retry\.yml\/dispatches$/);

  const invalid = makeResponse();
  await cmsHandler(request("POST", "dispatch-ocr-workflow", { mode: "arbitrary" }, cookie), invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(paths.length, 1);
});

test("full-CMS invitations redeem with administrator access", async () => {
  let inviteFile;
  global.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (!path.endsWith("/contents/.cms-invites.json")) {
      throw new Error(`Unexpected GitHub request: ${options.method} ${url}`);
    }
    if (options.method === "GET") {
      if (!inviteFile) return { ok: false, status: 404, text: async () => JSON.stringify({ message: "Not Found" }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({
        sha: "a".repeat(40),
        content: Buffer.from(JSON.stringify(inviteFile)).toString("base64")
      }) };
    }
    inviteFile = JSON.parse(Buffer.from(JSON.parse(options.body).content, "base64").toString("utf8"));
    return { ok: true, status: 200, text: async () => JSON.stringify({ sha: "a".repeat(40) }) };
  };

  const ownerCookie = await adminCookie();
  const created = makeResponse();
  await cmsHandler(request("POST", "create-invite", { role: "admin" }, ownerCookie), created);
  assert.equal(created.statusCode, 201);
  assert.equal(inviteFile.invites[0].role, "admin");

  const redeemed = makeResponse();
  await cmsHandler(request("POST", "redeem-invite", {
    code: JSON.parse(created.body).code,
    name: "Full Admin"
  }), redeemed);
  assert.equal(redeemed.statusCode, 200);
  assert.equal(JSON.parse(redeemed.body).role, "admin");

  const session = makeResponse();
  await cmsHandler(request("GET", "session", undefined, redeemed.headers["Set-Cookie"].split(";")[0]), session);
  assert.equal(JSON.parse(session.body).role, "admin");
});