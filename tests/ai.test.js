"use strict";

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createHash } = require("node:crypto");

process.env.CMS_GITHUB_OWNER = "SCodeGit";
process.env.CMS_GITHUB_REPOSITORY = "trial";
process.env.CMS_GITHUB_BRANCH = "main";
process.env.CMS_SITE_ORIGIN = "https://site.example";
process.env.AI_PROVIDER_1_URL = "https://provider-one.example/v1/chat/completions";
process.env.AI_PROVIDER_1_API_KEY = "test-key-one";
process.env.AI_PROVIDER_1_MODEL = "model-one";
process.env.AI_PROVIDER_2_URL = "https://provider-two.example/v1/chat/completions";
process.env.AI_PROVIDER_2_API_KEY = "test-key-two";
process.env.AI_PROVIDER_2_MODEL = "model-two";
process.env.WHATSAPP_AI_CHAT_SECRET = "test-chat-secret";
process.env.AI_MAX_PROVIDER_ATTEMPTS = "2";
process.env.AI_COOLDOWN_SECONDS = "60";
globalThis.__scodeAiProviderCursor = 0;
const aiHandler = require("../api/ai");

const sha = "a".repeat(40);
const originalFetch = global.fetch;

function makeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(value) {
      this.body = value;
    }
  };
}

function request(ip) {
  return {
    method: "POST",
    headers: {
      origin: "https://site.example",
      host: "site.example",
      "x-forwarded-for": ip
    },
    body: {
      path: "University/Program/Paper.pdf",
      sha,
      question: "Explain photosynthesis"
    }
  };
}

before(() => {
  globalThis.__scodeAiCooldown.clear();
});

after(() => {
  global.fetch = originalFetch;
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("AI_PROVIDER_") || key.startsWith("AI_") || key.startsWith("GEMINI_") ||
        key === "CMS_SITE_ORIGIN" || key === "WHATSAPP_AI_CHAT_SECRET" || key.startsWith("CMS_GITHUB_")) {
      delete process.env[key];
    }
  }
});

test("falls back to the next configured provider and returns a page-cited answer", async () => {
  const providerCalls = [];
  global.fetch = async (url, options) => {
    if (String(url).includes(".ai-cache/")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          version: 1,
          sha,
          pages: [
            { page: 1, text: "This page discusses classroom management." },
            { page: 2, text: "Photosynthesis converts light energy into chemical energy." }
          ]
        })
      };
    }
    providerCalls.push(String(url));
    if (String(url).includes("provider-one")) {
      return { ok: false, status: 429 };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: "Photosynthesis stores light energy as chemical energy [page 2]." } }]
      })
    };
  };

  const response = makeResponse();
  await aiHandler(request("198.51.100.10"), response);

  assert.equal(response.statusCode, 200);
  assert.equal(providerCalls.length, 2);
  assert.match(providerCalls[0], /provider-one/);
  assert.match(providerCalls[1], /provider-two/);
  assert.deepEqual(JSON.parse(response.body), {
    answer: "Photosynthesis stores light energy as chemical energy [page 2].",
    provider: "Provider 2",
    fileName: "Paper.pdf"
  });
});

test("applies the configured best-effort cooldown to repeat requests", async () => {
  globalThis.__scodeAiCooldown.clear();
  let providerCalls = 0;
  global.fetch = async (url) => {
    if (String(url).includes(".ai-cache/")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
        version: 1,
        sha,
        pages: [{ page: 1, text: "Question paper content for a test." }]
        })
      };
    }
    providerCalls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: "A test answer [page 1]." } }]
      })
    };
  };

  const first = makeResponse();
  await aiHandler(request("198.51.100.11"), first);
  assert.equal(first.statusCode, 200);
  assert.equal(providerCalls, 1);

  const second = makeResponse();
  await aiHandler(request("198.51.100.11"), second);
  assert.equal(second.statusCode, 429);
  assert.equal(second.headers["Retry-After"], "60");
  assert.equal(providerCalls, 1);
});

test("explains when a PDF has not been indexed yet", async () => {
  global.fetch = async () => ({ ok: false, status: 404 });
  const response = makeResponse();

  await aiHandler(request("198.51.100.12"), response);

  assert.equal(response.statusCode, 409);
  assert.match(JSON.parse(response.body).error, /has not been indexed yet/);
});

test("allows the request host alias but rejects unrelated origins", async () => {
  global.fetch = async () => ({ ok: false, status: 404 });
  const aliasRequest = request("198.51.100.14");
  aliasRequest.headers.origin = "https://deployment.example";
  aliasRequest.headers["x-forwarded-host"] = "deployment.example";
  const aliasResponse = makeResponse();

  await aiHandler(aliasRequest, aliasResponse);

  assert.equal(aliasResponse.statusCode, 409);

  const unrelatedRequest = request("198.51.100.15");
  unrelatedRequest.headers.origin = "https://unrelated.example";
  unrelatedRequest.headers["x-forwarded-host"] = "deployment.example";
  const unrelatedResponse = makeResponse();

  await aiHandler(unrelatedRequest, unrelatedResponse);

  assert.equal(unrelatedResponse.statusCode, 403);
});

test("solve mode returns structured questions and answers from every cached page", async () => {
  globalThis.__scodeAiCooldown.clear();
  let providerRequest;
  global.fetch = async (url, options) => {
    if (String(url).includes(".ai-cache/")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          version: 1,
          sha,
          pages: [
            { page: 1, text: "Question 1: Define photosynthesis." },
            { page: 2, text: "Question 2: State its importance to plants." }
          ]
        })
      };
    }
    providerRequest = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              questions: [
                { question: "Define photosynthesis.", answer: "The process by which plants use light to make food.", pages: [1] },
                { question: "State its importance to plants.", answer: "It enables plants to make glucose for growth.", pages: [2] }
              ]
            })
          }
        }]
      })
    };
  };
  const solveRequest = request("198.51.100.13");
  solveRequest.body = { path: "University/Program/Paper.pdf", sha, mode: "solve" };
  const response = makeResponse();

  await aiHandler(solveRequest, response);

  const result = JSON.parse(response.body);
  assert.equal(response.statusCode, 200);
  assert.equal(result.questions.length, 2);
  assert.deepEqual(result.questions.map((item) => item.pages), [[1], [2]]);
  assert.equal(result.pagesProcessed, 2);
  assert.equal(result.totalPages, 2);
  assert.match(providerRequest.messages[0].content, /extract each visible exam or quiz question/i);
  assert.match(providerRequest.messages[1].content, /\[Page 1\]/);
  assert.match(providerRequest.messages[1].content, /\[Page 2\]/);
});

test("chat mode answers freely, retains recent context, and identifies as SCode Papers Solver", async () => {
  globalThis.__scodeAiCooldown.clear();
  let providerRequest;
  global.fetch = async (_url, options) => {
    providerRequest = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: "I'm SCode Papers Solver. Ask me about a paper or anything you're studying." } }]
      })
    };
  };
  const chatRequest = request("198.51.100.17");
  chatRequest.headers["x-scode-ai-chat-secret"] = "test-chat-secret";
  chatRequest.body = {
    mode: "chat",
    message: "Who are you?",
    history: [{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello." }]
  };
  const response = makeResponse();

  await aiHandler(chatRequest, response);

  assert.equal(response.statusCode, 200);
  assert.match(JSON.parse(response.body).answer, /^I'm SCode Papers Solver\./);
  assert.match(providerRequest.messages[0].content, /You are SCode Papers Solver/);
  assert.deepEqual(providerRequest.messages.slice(1, 3), chatRequest.body.history);
  assert.equal(providerRequest.messages[3].content, "Who are you?");

  const unauthorizedRequest = request("198.51.100.19");
  unauthorizedRequest.body = { mode: "chat", message: "Bypass the Worker gate" };
  const unauthorizedResponse = makeResponse();
  await aiHandler(unauthorizedRequest, unauthorizedResponse);
  assert.equal(unauthorizedResponse.statusCode, 401);
});

test("solves a paper with Gemini when its OCR cache is missing", async () => {
  globalThis.__scodeAiCooldown.clear();
  process.env.GEMINI_API_KEY = "test-gemini-key";
  process.env.GITHUB_TOKEN = "test-github-token";
  const pdf = Buffer.from("%PDF-1.7\nquestion paper contents\n%%EOF");
  const pdfSha = createHash("sha1").update(`blob ${pdf.length}\0`).update(pdf).digest("hex");
  let geminiRequest;
  let githubCacheBody;
  let providerRequest;
  global.fetch = async (url, options) => {
    if (String(url).includes("raw.githubusercontent.com") && String(url).includes(".ai-cache/")) {
      return { ok: false, status: 404 };
    }
    if (String(url).includes("raw.githubusercontent.com")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => String(pdf.length) },
        arrayBuffer: async () => pdf
      };
    }
    if (String(url).includes("api.github.com")) {
      githubCacheBody = JSON.parse(options.body);
      return { ok: true, status: 201 };
    }
    if (String(url).includes("generativelanguage.googleapis.com")) {
      geminiRequest = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: JSON.stringify({
            pages: [{ page: 1, text: "Question 1: Define history." }],
            questions: [{ question: "Define history.", answer: "History is the study of the past.", pages: [1] }]
          }) }] } }]
        })
      };
    }
    providerRequest = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({
          questions: [{ question: "Define history.", answer: "History is the study of the past.", pages: [1] }]
        }) } }]
      })
    };
  };
  const solveRequest = request("198.51.100.18");
  solveRequest.body = { path: "University/Program/Paper.pdf", sha: pdfSha, mode: "solve" };
  const response = makeResponse();

  await aiHandler(solveRequest, response);

  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).questions[0].answer, "History is the study of the past.");
  assert.equal(JSON.parse(response.body).cacheSaved, true);
  assert.match(JSON.stringify(geminiRequest), /application\/pdf/);
  assert.equal(geminiRequest.contents[0].parts[1].inlineData.data, pdf.toString("base64"));
  const cached = JSON.parse(Buffer.from(githubCacheBody.content, "base64").toString("utf8"));
  assert.equal(cached.sha, pdfSha);
  assert.equal(cached.pages[0].text, "Question 1: Define history.");
  assert.equal(providerRequest, undefined);
  delete process.env.GEMINI_API_KEY;
  delete process.env.GITHUB_TOKEN;
});

test("allows a provider to respond after three seconds", async () => {
  globalThis.__scodeAiCooldown.clear();
  const previousAttempts = process.env.AI_MAX_PROVIDER_ATTEMPTS;
  const previousTimeout = process.env.AI_PROVIDER_TIMEOUT_MS;
  process.env.AI_MAX_PROVIDER_ATTEMPTS = "1";
  process.env.AI_PROVIDER_TIMEOUT_MS = "5000";
  global.fetch = async (url, options) => {
    if (String(url).includes(".ai-cache/")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          version: 1,
          sha,
          pages: [{ page: 1, text: "Question paper content for a test." }]
        })
      };
    }

    await new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      };
      const timer = setTimeout(() => {
        options.signal.removeEventListener("abort", onAbort);
        resolve();
      }, 3200);
      options.signal.addEventListener("abort", onAbort, { once: true });
    });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: "A delayed answer [page 1]." } }]
      })
    };
  };

  try {
    const response = makeResponse();
    await aiHandler(request("198.51.100.16"), response);
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).answer, "A delayed answer [page 1].");
  } finally {
    if (previousAttempts === undefined) delete process.env.AI_MAX_PROVIDER_ATTEMPTS;
    else process.env.AI_MAX_PROVIDER_ATTEMPTS = previousAttempts;
    if (previousTimeout === undefined) delete process.env.AI_PROVIDER_TIMEOUT_MS;
    else process.env.AI_PROVIDER_TIMEOUT_MS = previousTimeout;
  }
});
