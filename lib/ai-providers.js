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
    const name = typeof env[`${prefix}_NAME`] === "string" &&
      env[`${prefix}_NAME`].trim()
      ? env[`${prefix}_NAME`].trim()
      : `Provider ${slot}`;
    if (![url, apiKey, model].some(Boolean)) continue;
    if (![url, apiKey, model].every((value) => typeof value === "string" && value.trim())) {
      throw providerConfigError(`${prefix} must define URL, API_KEY, and MODEL together.`);
    }

    let endpoint;
    try {
      endpoint = new URL(url.trim());
    } catch {
      throw providerConfigError(`${prefix}_URL must be a valid HTTPS chat-completions URL.`);
    }
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
        endpoint.hash || endpoint.search) {
      throw providerConfigError(
        `${prefix}_URL must use HTTPS and must not contain credentials, query parameters, or a fragment.`
      );
    }
    if (!/\/chat\/completions\/?$/.test(endpoint.pathname)) {
      throw providerConfigError(`${prefix}_URL must end in /chat/completions.`);
    }
    if (!/^[\x20-\x7E]{1,40}$/.test(name)) {
      throw providerConfigError(`${prefix}_NAME must be 1-40 printable ASCII characters.`);
    }
    providers.push({ name, url: endpoint.toString(), apiKey: apiKey.trim(), model: model.trim() });
  }

  if (!providers.length) {
    throw providerConfigError("AI is not configured yet. Add at least one AI provider.");
  }
  return providers;
}

module.exports = { configuredProviders };
