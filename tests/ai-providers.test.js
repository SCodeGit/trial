"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { configuredProviders } = require("../lib/ai-providers");

test("trims provider values and accepts readable names with punctuation", () => {
  const providers = configuredProviders({
    AI_PROVIDER_1_URL: " https://generativelanguage.googleapis.com/v1beta/openai/chat/completions ",
    AI_PROVIDER_1_API_KEY: " test-key ",
    AI_PROVIDER_1_MODEL: " gemini-model ",
    AI_PROVIDER_1_NAME: " Google Gemini (Free) "
  });

  assert.deepEqual(providers, [{
    name: "Google Gemini (Free)",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    apiKey: "test-key",
    model: "gemini-model"
  }]);
});

test("reports invalid URL requirements without exposing provider values", () => {
  assert.throws(() => configuredProviders({
    AI_PROVIDER_1_URL: "https://provider.example/v1/chat/completions?key=hidden",
    AI_PROVIDER_1_API_KEY: "secret-value",
    AI_PROVIDER_1_MODEL: "model"
  }), {
    message: "AI_PROVIDER_1_URL must use HTTPS and must not contain credentials, query parameters, or a fragment."
  });
  assert.throws(() => configuredProviders({
    AI_PROVIDER_1_URL: "https://provider.example/v1/completions",
    AI_PROVIDER_1_API_KEY: "secret-value",
    AI_PROVIDER_1_MODEL: "model"
  }), {
    message: "AI_PROVIDER_1_URL must end in /chat/completions."
  });
});
