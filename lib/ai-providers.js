"use strict";

const MAX_PROVIDERS = 10;

function providerConfigError(message) {
  const error = new Error(message);
  error.status = 503;
  return error;
}

function configuredProviders(env = process.env) {
  const providers = [];
  for (let slot = 1; slot <= MAX_PROVIDERS; slot += 1) {
    const prefix = `AI_PROVIDER_${slot}`;
    const url = env[`${prefix}_URL`];
    const apiKey = env[`${prefix}_API_KEY`];
    const model = env[`${prefix}_MODEL`];
    const name = env[`${prefix}_NAME`] || `Provider ${slot}`;
    if (![url, apiKey, model].some(Boolean)) continue;
    if (![url, apiKey, model].every((value) => typeof value === "string" && value.trim())) {
      throw providerConfigError(`${prefix} must define URL, API_KEY, and MODEL together.`);
    }

    let endpoint;
    try {
      endpoint = new URL(url);
    } catch {
      throw providerConfigError(`${prefix}_URL must be a valid HTTPS chat-completions URL.`);
    }
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
        endpoint.hash || endpoint.search || !/\/chat\/completions\/?$/.test(endpoint.pathname) ||
        !/^[A-Za-z0-9 ._-]{1,40}$/.test(name)) {
      throw providerConfigError(`${prefix} has invalid provider configuration.`);
    }
    providers.push({ name, url: endpoint.toString(), apiKey: apiKey.trim(), model: model.trim() });
  }

  if (!providers.length) {
    throw providerConfigError("AI is not configured yet. Add at least one AI provider.");
  }
  return providers;
}

module.exports = { configuredProviders };
