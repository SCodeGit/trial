const MESSAGE_KEYS = [
  "welcome",
  "help",
  "level_prompt",
  "semester_prompt",
  "result_intro",
  "no_results",
  "paywall",
  "registration_closed",
  "email_prompt",
  "payment_started",
  "payment_pending",
  "payment_success",
  "payment_recovered",
  "pass_scheduled",
  "payment_failed",
  "pass_already_active",
  "promo_invalid",
  "promo_applied",
  "bot_locked",
  "pdf_sent",
  "bulk_sent",
  "copy_text_intro",
  "text_unavailable",
  "diagram_warning",
  "meta_ai_handoff",
  "general_error",
  "renewal_template_notice"
];

const TEMPLATE_VARIABLES = new Set([
  "count", "shown_count", "papers", "actions", "website_url", "price", "checkout_url", "reference", "expiry_date",
  "start_date", "semester", "paper_name", "pdf_url", "text", "sent_count",
  "total_count"
]);

const SUBJECT_ALIASES = new Map([
  ["geo", "geography"],
  ["geog", "geography"],
  ["goegraphy", "geography"],
  ["geography", "geography"],
  ["hist", "history"],
  ["his", "history"],
  ["history", "history"],
  ["soc", "social"],
  ["social", "social"],
  ["edu", "education"],
  ["education", "education"]
]);

const SUBJECT_TERMS = new Set([
  "geography", "history", "social", "education"
]);

const STOP_WORDS = new Set([
  "a", "and", "any", "for", "in", "of", "or", "past", "paper", "papers",
  "question", "questions", "the", "to", "with", "year"
]);

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function normalizePhone(value) {
  if (typeof value !== "string" || !/^\+?[\d\s().-]+$/.test(value.trim())) {
    throw new HttpError(400, "Enter a WhatsApp number in international format.");
  }
  if (/^0\d{9}$/.test(value.trim())) {
    throw new HttpError(400, "Enter the WhatsApp number with its country code, for example 233...");
  }
  const phone = value.replace(/[^\d]/g, "");
  if (!/^\d{8,15}$/.test(phone)) throw new HttpError(400, "Enter a WhatsApp number in international format.");
  return phone;
}

export function normalizeSearch(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(?:l|lvl|level|year)\s*(100|200|300|400)\b/g, " $1 ")
    .replace(/\b(?:sem|semester|s)\s*([12])\b/g, " semester $1 ")
    .replace(/\b(first|one)\s+semester\b/g, " semester 1 ")
    .replace(/\b(second|two)\s+semester\b/g, " semester 2 ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .map((token) => SUBJECT_ALIASES.get(token) || token)
    .join(" ");
}

export function parseSearchFilters(value) {
  const normalized = normalizeSearch(value);
  const levelMatch = normalized.match(/\b(100|200|300|400)\b/);
  const semesterMatch = normalized.match(/\bsemester\s+([12])\b/);
  const yearMatch = normalized.match(/\b(?:19|20)\d{2}\b/);
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const keywords = tokens.filter((token) =>
    !/^(100|200|300|400|1|2)$/.test(token) &&
    !/^(?:19|20)\d{2}$/.test(token) &&
    token !== "semester" &&
    !STOP_WORDS.has(token)
  );
  return {
    level: levelMatch ? `Level ${levelMatch[1]}` : null,
    semester: semesterMatch ? `Semester ${semesterMatch[1]}` : null,
    year: yearMatch ? yearMatch[0] : null,
    keywords
  };
}

export function parseDownloadCommand(value) {
  const input = String(value || "").trim();
  if (/^(?:all|download(?:\s+all)?|bulk(?:\s+download)?)$/i.test(input)) return "all";
  const paperMatch = input.match(/^(?:pdf|download)\s+(\d+)$/i);
  const position = paperMatch ? Number(paperMatch[1]) : Number(input);
  return Number.isInteger(position) && position >= 1 && position <= 10
    ? position
    : null;
}

function editDistanceAtMostOne(left, right) {
  if (left === right) return true;
  if (Math.abs(left.length - right.length) > 1 || Math.min(left.length, right.length) < 5) return false;
  let leftIndex = 0;
  let rightIndex = 0;
  let edits = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      leftIndex += 1;
      rightIndex += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (left.length > right.length) leftIndex += 1;
    else if (right.length > left.length) rightIndex += 1;
    else {
      leftIndex += 1;
      rightIndex += 1;
    }
  }
  if (leftIndex < left.length || rightIndex < right.length) edits += 1;
  return edits <= 1;
}

function matchesKeyword(keyword, text) {
  const words = text.split(/\s+/);
  return words.some((word) =>
    word === keyword ||
    (keyword.length >= 3 && word.startsWith(keyword)) ||
    editDistanceAtMostOne(keyword, word)
  );
}

export function scorePaperMatch(paper, filters) {
  const title = normalizeSearch(paper.name);
  const year = filters.year;
  const subjectTerms = filters.keywords.filter((term) => SUBJECT_TERMS.has(term));
  const otherTerms = filters.keywords.filter((term) => !SUBJECT_TERMS.has(term));
  if (year && !new RegExp(`(?:^|\\s)${year}(?:$|\\s)`).test(title)) return 0;

  const titleHasAllSubjects = subjectTerms.every((term) => matchesKeyword(term, title));
  const program = normalizeSearch(paper.program || "");
  const programHasAllSubjects = subjectTerms.length > 1 &&
    subjectTerms.every((term) => matchesKeyword(term, program));
  if (!titleHasAllSubjects && !programHasAllSubjects) return 0;
  if (!otherTerms.every((term) => matchesKeyword(term, title))) return 0;
  return Math.max(1, subjectTerms.length + otherTerms.length);
}

export function requiresLevelSelection(filters) {
  return filters.keywords.some((term) => SUBJECT_TERMS.has(term)) && !filters.level;
}

export function paginateResults(results, requestedPage, pageSize = 10) {
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 10;
  const totalPages = Math.ceil(results.length / size);
  const page = Math.max(1, Math.min(
    Number.isSafeInteger(requestedPage) ? requestedPage : 1,
    Math.max(1, totalPages)
  ));
  const start = (page - 1) * size;
  return {
    page,
    totalPages,
    start,
    results: results.slice(start, start + size)
  };
}

function parseGhsToPesewas(value, minimum = 1) {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new HttpError(400, "Enter a valid GHS amount.");
  }
  const input = String(value).trim();
  const match = input.match(/^(\d{1,7})(?:\.(\d{1,2}))?$/);
  if (!match) throw new HttpError(400, "Enter a GHS amount with no more than two decimal places.");
  const pesewas = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0") || 0);
  if (!Number.isSafeInteger(pesewas) || pesewas < minimum) {
    throw new HttpError(400, "The GHS amount is outside the allowed range.");
  }
  return pesewas;
}

function formatGhs(pesewas) {
  if (!Number.isSafeInteger(pesewas)) return "";
  return `GH₵${Math.floor(pesewas / 100)}.${String(pesewas % 100).padStart(2, "0")}`;
}

function summarizePremiumAnalytics(passes, paymentSummary, now = new Date()) {
  const activePasses = passes.filter((pass) => {
    const today = localDate(now, pass.timezone);
    return pass.start_date <= today && today <= pass.end_date;
  });
  const paidAmountPesewas = Number(paymentSummary?.paid_amount_pesewas || 0);
  if (!Number.isSafeInteger(paidAmountPesewas) || paidAmountPesewas < 0) {
    throw new HttpError(500, "Verified payment totals exceed the supported reporting range.");
  }
  return {
    activeUsers: new Set(activePasses.map((pass) => pass.phone)).size,
    activePasses: activePasses.length,
    payingUsers: Number(paymentSummary?.paying_users || 0),
    paidPayments: Number(paymentSummary?.paid_payments || 0),
    paidAmountPesewas,
    members: activePasses.slice(0, 50)
  };
}

function metaAppSecret(env) {
  return env.META_APP_SECRET || env.WHATSAPP_APP_SECRET;
}

function validateTimeZone(timeZone) {
  if (typeof timeZone !== "string" || timeZone.length > 80) {
    throw new HttpError(400, "Choose a valid time zone.");
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format(new Date());
  } catch {
    throw new HttpError(400, "Choose a valid IANA time zone.");
  }
  return timeZone;
}

function localDate(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

export function chooseSemester(semesters, now = new Date()) {
  const active = [];
  const upcoming = [];
  for (const semester of semesters) {
    const today = localDate(now, semester.timezone);
    if (semester.start_date <= today && today <= semester.end_date) active.push(semester);
    else if (semester.start_date > today) upcoming.push(semester);
  }
  active.sort((left, right) => left.end_date.localeCompare(right.end_date));
  upcoming.sort((left, right) => left.start_date.localeCompare(right.start_date));
  if (active.length > 1) {
    throw new HttpError(503, "The configured semester calendar has overlapping active semesters.");
  }
  return active[0] || upcoming[0] || null;
}

async function saleSemester(db, now = new Date()) {
  const semesters = await all(db, "SELECT * FROM semester_calendar ORDER BY start_date");
  const selected = chooseSemester(semesters, now);
  const hasUpcoming = semesters.some((semester) =>
    semester.start_date > localDate(now, semester.timezone)
  );
  return hasUpcoming ? selected : null;
}

function validateDate(value, fieldName) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, `${fieldName} must use YYYY-MM-DD.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, `${fieldName} is not a valid calendar date.`);
  }
  return value;
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    throw new HttpError(500, "Stored bot data is invalid. Contact the administrator.");
  }
}

async function all(db, query, ...values) {
  const result = await db.prepare(query).bind(...values).all();
  return result.results || [];
}

async function first(db, query, ...values) {
  return db.prepare(query).bind(...values).first();
}

async function setting(db, key) {
  const row = await first(db, "SELECT value FROM settings WHERE key = ?", key);
  return row ? row.value : null;
}

async function loadSettings(db) {
  const rows = await all(db, "SELECT key, value FROM settings");
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

async function loadMessage(db, key) {
  const row = await first(db, "SELECT body FROM messages WHERE key = ?", key);
  if (!row) throw new HttpError(503, `The ${key} student message is not configured.`);
  return row.body;
}

function renderTemplate(template, values) {
  return template.replace(/\{([a-z_]+)\}/g, (placeholder, name) => {
    if (!TEMPLATE_VARIABLES.has(name)) return placeholder;
    return String(values[name] ?? "");
  });
}

async function sendWhatsApp(env, to, payload) {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_API_VERSION) {
    throw new HttpError(503, "WhatsApp Cloud API is not configured yet.");
  }
  if (!/^v\d+\.\d+$/.test(env.WHATSAPP_API_VERSION)) {
    throw new HttpError(503, "WHATSAPP_API_VERSION must be a supported Graph API version.");
  }
  const url = `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      ...payload
    })
  });
  if (!response.ok) {
    console.error("WhatsApp delivery failed:", response.status, url);
    throw new HttpError(502, "WhatsApp could not deliver the message.");
  }
}

async function sendText(env, to, text) {
  const characters = Array.from(String(text));
  for (let offset = 0; offset < characters.length; offset += 3500) {
    const part = characters.slice(offset, offset + 3500).join("");
    await sendWhatsApp(env, to, {
      type: "text",
      text: { preview_url: false, body: part }
    });
  }
}

async function sendConfigured(env, to, key, values = {}) {
  await sendText(env, to, renderTemplate(await loadMessage(env.DB, key), values));
}

async function sendLevelMenu(env, to) {
  await sendWhatsApp(env, to, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: await loadMessage(env.DB, "level_prompt") },
      action: {
        button: "Choose level",
        sections: [{
          title: "Levels",
          rows: [100, 200, 300, 400].map((level) => ({
            id: `level:${level}`,
            title: `Level ${level}`
          }))
        }]
      }
    }
  });
}

async function sendSemesterMenu(env, to) {
  await sendWhatsApp(env, to, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: await loadMessage(env.DB, "semester_prompt") },
      action: {
        button: "Choose semester",
        sections: [{
          title: "Semesters",
          rows: [
            { id: "semester:1", title: "Semester 1" },
            { id: "semester:2", title: "Semester 2" }
          ]
        }]
      }
    }
  });
}

async function sendSearchPageButtons(env, to, page, totalPages, totalCount) {
  const buttons = [];
  if (page > 1) {
    buttons.push({
      type: "reply",
      reply: { id: `search:page:${page - 1}`, title: "Previous" }
    });
  }
  if (page < totalPages) {
    const first = page * 10 + 1;
    const last = Math.min(page * 10 + 10, totalCount);
    buttons.push({
      type: "reply",
      reply: { id: `search:page:${page + 1}`, title: `Next ${first}-${last}` }
    });
  }
  if (!buttons.length) return;
  await sendWhatsApp(env, to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: `Browse more papers (${totalCount} total).` },
      action: { buttons }
    }
  });
}

async function sendDownloadButtons(env, to) {
  await sendWhatsApp(env, to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: "Download papers from this results page." },
      action: {
        buttons: [
          { type: "reply", reply: { id: "paper:1", title: "Download 1" } },
          { type: "reply", reply: { id: "download:all", title: "Download all" } }
        ]
      }
    }
  });
}

async function getUserState(db, phone) {
  const row = await first(db, "SELECT state_json FROM user_state WHERE phone = ?", phone);
  return row ? safeJson(row.state_json) : {};
}

async function enforceMessageRateLimit(db, phone, now = Date.now()) {
  const windowStart = Math.floor(now / 60000);
  await db.prepare(
    `INSERT INTO inbound_rate_limits (phone, window_start, message_count)
     VALUES (?, ?, 1)
     ON CONFLICT(phone) DO UPDATE SET
       message_count = CASE
         WHEN inbound_rate_limits.window_start = excluded.window_start
         THEN inbound_rate_limits.message_count + 1
         ELSE 1
       END,
       window_start = excluded.window_start`
  ).bind(phone, windowStart).run();
  const row = await first(db, "SELECT message_count FROM inbound_rate_limits WHERE phone = ?", phone);
  if (row?.message_count > 30) {
    throw new HttpError(429, "Too many messages arrived at once. Please wait a minute and try again.");
  }
}

async function saveUserState(db, phone, state) {
  await db.prepare(
    `INSERT INTO user_state (phone, state_json, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(phone) DO UPDATE SET state_json = excluded.state_json, updated_at = CURRENT_TIMESTAMP`
  ).bind(phone, JSON.stringify(state)).run();
}

async function saveUserEmail(db, phone, email) {
  await db.prepare(
    `INSERT INTO users (phone, email, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(phone) DO UPDATE SET email = excluded.email, updated_at = CURRENT_TIMESTAMP`
  ).bind(phone, email.toLowerCase()).run();
}

async function activePass(db, phone, now = new Date()) {
  const passes = await all(db,
    `SELECT p.id, p.semester_id, p.status, s.start_date, s.end_date, s.timezone
     FROM passes p JOIN semester_calendar s ON s.id = p.semester_id
     WHERE p.phone = ? AND p.status = 'active'`,
    phone
  );
  return passes.some((pass) => {
    const today = localDate(now, pass.timezone);
    return pass.start_date <= today && today <= pass.end_date;
  });
}

async function sendAccessOptions(env, phone, settings) {
  const price = Number(settings.price_pesewas);
  if (settings.checkout_enabled === "1" && Number.isSafeInteger(price) && price >= 100) {
    await sendConfigured(env, phone, "paywall", {
      price: formatGhs(price),
      website_url: settings.website_url || "https://scode-pq.thevaltiss.com/"
    });
    return;
  }
  await sendConfigured(env, phone, "registration_closed", {
    website_url: settings.website_url || "https://scode-pq.thevaltiss.com/"
  });
}

async function searchPapers(db, query) {
  const filters = parseSearchFilters(query);
  if (!filters.keywords.length && !filters.level && !filters.semester && !filters.year) return [];
  const candidates = await all(db,
    `SELECT path, name, level, semester, program, category, blob_sha, pdf_url, contains_diagram
     FROM papers
     WHERE (? IS NULL OR level = ?)
       AND (? IS NULL OR semester = ?)
     ORDER BY name COLLATE NOCASE
     LIMIT 5000`,
    filters.level, filters.level, filters.semester, filters.semester
  );
  return candidates
    .map((paper) => ({ paper, score: scorePaperMatch(paper, filters) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.paper.name.localeCompare(right.paper.name))
    .map((entry) => entry.paper);
}

async function searchAndReply(env, phone, query, state, requestedPage = 1) {
  const matches = await searchPapers(env.DB, query);
  const page = paginateResults(matches, requestedPage);
  const visible = page.results;
  state.lastResults = visible.map((paper) => paper.path);
  state.lastSearchQuery = query;
  state.lastSearchPage = page.page;
  state.awaitingEmail = false;
  await saveUserState(env.DB, phone, state);
  if (!visible.length) {
    const settings = await loadSettings(env.DB);
    await sendConfigured(env, phone, "no_results", {
      website_url: settings.website_url || "https://scode-pq.thevaltiss.com/"
    });
    return;
  }
  const lines = visible.map((paper, index) => `${index + 1}. ${paper.name}`);
  const hasPass = await activePass(env.DB, phone);
  const pageLabel = page.totalPages > 1 ? `Page ${page.page} of ${page.totalPages}\n` : "";
  await sendConfigured(env, phone, "result_intro", {
    count: matches.length,
    shown_count: visible.length,
    papers: `${pageLabel}${lines.join("\n")}`,
    actions: hasPass
      ? "Tap Download 1 or Download all for this page. Reply with a paper number (1–10) or PDF 3 to choose another paper."
      : "Free browser downloads are available below. Use Next if shown for more results."
  });
  if (hasPass) await sendDownloadButtons(env, phone);
  await sendSearchPageButtons(env, phone, page.page, page.totalPages, matches.length);
  if (!hasPass) await sendAccessOptions(env, phone, await loadSettings(env.DB));
}

async function findLastResult(env, phone, state, position) {
  if (!Number.isInteger(position) || position < 1 || position > (state.lastResults || []).length) {
    throw new HttpError(400, "Choose a paper number from your most recent results.");
  }
  const path = state.lastResults[position - 1];
  const paper = await first(env.DB,
    `SELECT path, name, blob_sha, pdf_url, contains_diagram FROM papers WHERE path = ?`,
    path
  );
  if (!paper) throw new HttpError(404, "That paper is no longer in the question library. Search again.");
  return paper;
}

async function sendPaperPdf(env, phone, paper) {
  await sendWhatsApp(env, phone, {
    type: "document",
    document: {
      link: paper.pdf_url,
      filename: paper.name.toLowerCase().endsWith(".pdf") ? paper.name : `${paper.name}.pdf`,
      caption: paper.name.slice(0, 900)
    }
  });
}

async function sendPaperText(env, phone, paper) {
  const cacheUrl = `https://raw.githubusercontent.com/${encodeURIComponent(env.QUESTION_GITHUB_OWNER)}/${encodeURIComponent(env.QUESTION_GITHUB_REPOSITORY)}/${encodeURIComponent(env.QUESTION_GITHUB_BRANCH)}/.ai-cache/${encodeURIComponent(paper.blob_sha)}.json`;
  const response = await fetch(cacheUrl);
  if (response.status === 404) {
    await sendConfigured(env, phone, "text_unavailable", {
      paper_name: paper.name,
      pdf_url: paper.pdf_url
    });
    return;
  }
  if (!response.ok) {
    console.error("Question text cache request failed:", response.status, paper.path);
    throw new HttpError(502, "The copyable text could not be loaded. Please try again.");
  }
  const cache = await response.json();
  if (cache.sha !== paper.blob_sha || !Array.isArray(cache.pages)) {
    throw new HttpError(502, "The copyable text cache does not match this paper.");
  }
  const text = cache.pages
    .filter((page) => typeof page.text === "string")
    .map((page) => `Page ${page.page}\n${page.text.trim()}`)
    .join("\n\n")
    .trim();
  if (!text) {
    await sendConfigured(env, phone, "text_unavailable", {
      paper_name: paper.name,
      pdf_url: paper.pdf_url
    });
    return;
  }
  const intro = renderTemplate(await loadMessage(env.DB, "copy_text_intro"), {
    paper_name: paper.name,
    text: ""
  });
  const diagramNote = paper.contains_diagram
    ? await loadMessage(env.DB, "diagram_warning")
    : "";
  await sendText(env, phone, `${intro}${diagramNote}\n\n${text}`);
  await sendConfigured(env, phone, "meta_ai_handoff");
}

async function downloadPapers(env, phone, state, positions) {
  if (!(await activePass(env.DB, phone))) {
    await sendAccessOptions(env, phone, await loadSettings(env.DB));
    return;
  }
  if (!state.lastResults || !state.lastResults.length) {
    await sendConfigured(env, phone, "help");
    return;
  }
  const selectedPositions = positions === "all"
    ? state.lastResults.map((_, index) => index + 1)
    : positions;
  const failures = [];
  let sentCount = 0;
  for (const position of selectedPositions) {
    const paper = await findLastResult(env, phone, state, position);
    try {
      await sendPaperPdf(env, phone, paper);
      sentCount += 1;
    } catch (error) {
      console.error("PDF delivery failed:", paper.path, error.message);
      failures.push(paper.name);
    }
  }
  const summary = renderTemplate(await loadMessage(env.DB, "bulk_sent"), {
    sent_count: sentCount,
    total_count: selectedPositions.length
  });
  await sendText(env, phone, failures.length
    ? `${summary}\nCould not send: ${failures.join(", ")}. Download them here: ${(await loadSettings(env.DB)).website_url || "https://scode-pq.thevaltiss.com/"}`
    : summary);
}

async function sendRenewalTemplate(env, phone, semester) {
  if (!env.WHATSAPP_RENEWAL_TEMPLATE_NAME || !env.WHATSAPP_RENEWAL_TEMPLATE_LANGUAGE) {
    throw new HttpError(503, "The approved WhatsApp renewal template is not configured.");
  }
  await sendWhatsApp(env, phone, {
    type: "template",
    template: {
      name: env.WHATSAPP_RENEWAL_TEMPLATE_NAME,
      language: { code: env.WHATSAPP_RENEWAL_TEMPLATE_LANGUAGE },
      components: [{
        type: "body",
        parameters: [{ type: "text", text: semester.label }]
      }]
    }
  });
}

async function startCheckout(env, phone, state) {
  const settings = await loadSettings(env.DB);
  if (settings.checkout_enabled !== "1") {
    await sendConfigured(env, phone, "registration_closed", {
      website_url: settings.website_url || "https://scode-pq.thevaltiss.com/"
    });
    return;
  }
  const price = Number(settings.price_pesewas);
  if (!Number.isSafeInteger(price) || price < 100) {
    throw new HttpError(503, "The Super Admin has not configured a valid pass price.");
  }
  const semester = await saleSemester(env.DB);
  if (!semester) {
    await sendConfigured(env, phone, "registration_closed", {
      website_url: settings.website_url || "https://scode-pq.thevaltiss.com/"
    });
    return;
  }
  const existingPass = await first(env.DB,
    `SELECT p.status, s.label, s.start_date, s.end_date, s.timezone
     FROM passes p JOIN semester_calendar s ON s.id = p.semester_id
     WHERE p.phone = ? AND p.semester_id = ? AND p.status = 'active'`,
    phone, semester.id
  );
  if (existingPass) {
    const today = localDate(new Date(), existingPass.timezone);
    if (existingPass.start_date <= today && today <= existingPass.end_date) {
      await sendConfigured(env, phone, "pass_already_active", {
        semester: existingPass.label,
        expiry_date: existingPass.end_date
      });
      return;
    }
  }
  const user = await first(env.DB, "SELECT email FROM users WHERE phone = ?", phone);
  const email = user && user.email;
  const codes = Array.isArray(state.promoCodes) ? state.promoCodes : [];
  const reference = `SCPQ-${crypto.randomUUID()}`;
  const promotion = await calculatePromotions(env.DB, codes, phone, price, settings.allow_promo_combinations === "1");
  if (promotion.amount > 0 && (!env.PAYSTACK_SECRET_KEY || !env.PAYMENT_CALLBACK_URL)) {
    throw new HttpError(503, "Paystack checkout is not configured yet.");
  }
  const emailForPayment = promotion.amount === 0 ? email || null : email;
  if (promotion.amount > 0 && !emailForPayment) {
    state.awaitingEmail = true;
    await saveUserState(env.DB, phone, state);
    await sendConfigured(env, phone, "email_prompt");
    return;
  }
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const reservationStatements = promotion.codes.map((code) =>
    env.DB.prepare("INSERT INTO promo_reservations (reference, code, phone) VALUES (?, ?, ?)").bind(reference, code, phone)
  );
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO payments
       (reference, phone, email, amount_pesewas, currency, semester_id, status, promo_codes_json, expires_at)
       VALUES (?, ?, ?, ?, 'GHS', ?, ?, ?, ?)`
    ).bind(
      reference,
      phone,
      emailForPayment,
      promotion.amount,
      semester.id,
      promotion.amount === 0 ? "paid" : "pending",
      JSON.stringify(promotion.codes),
      expiresAt
    ),
    ...reservationStatements
  ]);
  if (promotion.amount === 0) {
    await completePaidPayment(env, reference);
    await notifyPayment(env, reference);
    state.promoCodes = [];
    await saveUserState(env.DB, phone, state);
    return;
  }
  let paystackResponse;
  let paystackData;
  try {
    paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: emailForPayment,
        amount: promotion.amount,
        currency: "GHS",
        reference,
        callback_url: env.PAYMENT_CALLBACK_URL,
        metadata: { whatsapp_phone: phone, semester_id: semester.id }
      })
    });
    paystackData = await paystackResponse.json();
  } catch (error) {
    await releasePayment(env.DB, reference, "failed");
    console.error("Paystack initialization request failed:", error.message);
    throw new HttpError(502, "Paystack could not start checkout. Please try again.");
  }
  if (!paystackResponse.ok || !paystackData.status ||
      !paystackData.data || typeof paystackData.data.authorization_url !== "string") {
    await releasePayment(env.DB, reference, "failed");
    console.error("Paystack initialization failed:", paystackResponse.status, reference);
    throw new HttpError(502, "Paystack could not start checkout. Please try again.");
  }
  await env.DB.prepare(
    "UPDATE payments SET checkout_url = ?, updated_at = CURRENT_TIMESTAMP WHERE reference = ? AND status = 'pending'"
  ).bind(paystackData.data.authorization_url, reference).run();
  state.promoCodes = [];
  state.awaitingEmail = false;
  await saveUserState(env.DB, phone, state);
  await sendConfigured(env, phone, "payment_started", {
    checkout_url: paystackData.data.authorization_url,
    reference
  });
}

async function handleUserMessage(env, message) {
  const phone = normalizePhone(message.from);
  await enforceMessageRateLimit(env.DB, phone);
  const state = await getUserState(env.DB, phone);
  const settings = await loadSettings(env.DB);
  if (settings.bot_enabled === "0") {
    await sendConfigured(env, phone, "bot_locked");
    return;
  }
  const text = typeof message.text?.body === "string" ? message.text.body.trim() : "";
  const interactiveId = message.interactive?.list_reply?.id ||
    message.interactive?.button_reply?.id || "";
  const input = interactiveId || text;
  if (!input) {
    await sendConfigured(env, phone, "help");
    return;
  }
  const lowered = input.toLowerCase().trim();
  if (/^(hi|hello|hey|start|menu|welcome)\b/.test(lowered)) {
    delete state.pendingSearch;
    delete state.selectedLevel;
    state.lastResults = [];
    delete state.lastSearchQuery;
    delete state.lastSearchPage;
    await saveUserState(env.DB, phone, state);
    await sendConfigured(env, phone, "welcome");
    await sendLevelMenu(env, phone);
    return;
  }
  if (/^level:(100|200|300|400)$/.test(lowered)) {
    state.selectedLevel = `Level ${lowered.split(":")[1]}`;
    if (state.pendingSearch) {
      const query = state.pendingSearch;
      delete state.pendingSearch;
      await searchAndReply(env, phone, `${query} ${state.selectedLevel}`, state);
      return;
    }
    await saveUserState(env.DB, phone, state);
    await sendSemesterMenu(env, phone);
    return;
  }
  if (/^semester:[12]$/.test(lowered)) {
    if (!state.selectedLevel) {
      await sendLevelMenu(env, phone);
      return;
    }
    await searchAndReply(env, phone, `${state.selectedLevel} semester ${lowered.split(":")[1]}`, state);
    return;
  }
  const pageMatch = lowered.match(/^search:page:(\d+)$/);
  if (interactiveId && pageMatch && state.lastSearchQuery) {
    await searchAndReply(env, phone, state.lastSearchQuery, state, Number(pageMatch[1]));
    return;
  }
  const paperButtonMatch = lowered.match(/^paper:(\d+)$/);
  if (interactiveId && paperButtonMatch) {
    await downloadPapers(env, phone, state, [Number(paperButtonMatch[1])]);
    return;
  }
  if (interactiveId && lowered === "download:all") {
    await downloadPapers(env, phone, state, "all");
    return;
  }
  if (state.awaitingEmail) {
    const emailInput = lowered.startsWith("email ") ? input.slice(6).trim() : input;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput) || emailInput.length > 254) {
      await sendConfigured(env, phone, "email_prompt");
      return;
    }
    await saveUserEmail(env.DB, phone, emailInput);
    state.awaitingEmail = false;
    await saveUserState(env.DB, phone, state);
    await startCheckout(env, phone, state);
    return;
  }
  const promoMatch = input.match(/^promo(?:\s+(.+))?$/i);
  if (promoMatch) {
    const codes = (promoMatch[1] || "").split(/[\s,]+/).map((code) => code.trim().toUpperCase()).filter(Boolean);
    if (!codes.length) {
      await sendConfigured(env, phone, "help");
      return;
    }
    try {
      const currentPrice = Number(settings.price_pesewas);
      await calculatePromotions(
        env.DB,
        codes,
        phone,
        Number.isSafeInteger(currentPrice) ? currentPrice : 0,
        settings.allow_promo_combinations === "1"
      );
      state.promoCodes = codes;
      await saveUserState(env.DB, phone, state);
      await sendConfigured(env, phone, "promo_applied");
    } catch (error) {
      if (!(error instanceof HttpError) || error.status < 400 || error.status >= 500) throw error;
      await sendConfigured(env, phone, "promo_invalid");
    }
    return;
  }
  if (/^(pay|buy|unlock)$/i.test(input)) {
    await startCheckout(env, phone, state);
    return;
  }
  const recoveryMatch = input.match(/^recover\s+([A-Za-z0-9_-]{6,100})$/i);
  if (recoveryMatch) {
    const payment = await first(env.DB,
      `SELECT p.status, s.end_date
       FROM payments p JOIN semester_calendar s ON s.id = p.semester_id
       WHERE p.reference = ? AND p.phone = ?`,
      recoveryMatch[1], phone
    );
    if (!payment) {
      await sendConfigured(env, phone, "payment_failed");
      return;
    }
    if (payment.status === "pending") {
      try {
        const completed = await verifyAndCompletePayment(env, recoveryMatch[1]);
        if (!completed) await sendConfigured(env, phone, "payment_pending");
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 409) throw error;
        await sendConfigured(env, phone, "payment_failed");
      }
    } else if (payment.status === "paid") {
      await sendConfigured(env, phone, "payment_recovered", { expiry_date: payment.end_date });
    } else {
      await sendConfigured(env, phone, "payment_failed");
    }
    return;
  }
  const downloadCommand = parseDownloadCommand(input);
  if (downloadCommand !== null) {
    await downloadPapers(
      env,
      phone,
      state,
      downloadCommand === "all" ? "all" : [downloadCommand]
    );
    return;
  }
  const textMatch = input.match(/^(?:text|copyable\s+text|get\s+copyable\s+text)\s+(\d+)$/i);
  if (textMatch) {
    if (!(await activePass(env.DB, phone))) {
      await sendAccessOptions(env, phone, settings);
      return;
    }
    const paper = await findLastResult(env, phone, state, Number(textMatch[1]));
    await sendPaperText(env, phone, paper);
    return;
  }
  const filters = parseSearchFilters(input);
  if (!filters.keywords.length && !filters.level && !filters.semester && !filters.year) {
    await sendConfigured(env, phone, "help");
    return;
  }
  if (requiresLevelSelection(filters)) {
    state.pendingSearch = input;
    state.lastResults = [];
    delete state.lastSearchQuery;
    delete state.lastSearchPage;
    await saveUserState(env.DB, phone, state);
    await sendLevelMenu(env, phone);
    return;
  }
  await searchAndReply(env, phone, input, state);
}

async function claimInboundMessage(db, messageId) {
  const inserted = await db.prepare(
    "INSERT INTO processed_messages (message_id, status) VALUES (?, 'processing') ON CONFLICT(message_id) DO NOTHING"
  ).bind(messageId).run();
  if (inserted.meta?.changes === 1) return true;
  const retried = await db.prepare(
      "UPDATE processed_messages SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE message_id = ? AND status = 'failed'"
  ).bind(messageId).run();
  return retried.meta?.changes === 1;
}

async function processWhatsAppWebhook(env, payload) {
  const messages = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      for (const message of change.value?.messages || []) messages.push(message);
    }
  }
    for (const message of messages) {
      if (!message.id || !(await claimInboundMessage(env.DB, message.id))) continue;
      try {
        await handleUserMessage(env, message);
        await env.DB.prepare(
          "UPDATE processed_messages SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE message_id = ?"
        ).bind(message.id).run();
      } catch (error) {
        if (error instanceof HttpError && error.status >= 400 && error.status < 500) {
          try {
            await sendConfigured(env, normalizePhone(message.from), "general_error");
            await env.DB.prepare(
              "UPDATE processed_messages SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE message_id = ?"
            ).bind(message.id).run();
          } catch (deliveryError) {
            await env.DB.prepare(
              "UPDATE processed_messages SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE message_id = ?"
            ).bind(message.id).run();
            throw deliveryError;
          }
          continue;
        }
        await env.DB.prepare(
          "UPDATE processed_messages SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE message_id = ?"
        ).bind(message.id).run();
        throw error;
      }
    }
  }

  async function calculatePromotions(db, codes, phone, originalAmount, combinationsEnabled) {
    if (!Array.isArray(codes) || codes.length > 5) {
      throw new HttpError(400, "Use no more than five promo codes per purchase.");
    }
    const normalizedCodes = [...new Set(codes.map((code) => String(code).trim().toUpperCase()))].sort();
    if (normalizedCodes.length !== codes.length ||
        normalizedCodes.some((code) => !/^[A-Z0-9_-]{3,32}$/.test(code))) {
      throw new HttpError(400, "One or more promo codes are invalid.");
    }
    if (normalizedCodes.length > 1 && !combinationsEnabled) {
      throw new HttpError(400, "Promo codes cannot be combined for this purchase.");
    }
    const promotions = [];
    for (const code of normalizedCodes) {
      const promo = await first(db, "SELECT * FROM promo_codes WHERE code = ?", code);
      if (!promo || !promo.active || promo.scope !== "semester_pass") {
        throw new HttpError(400, "A promo code is invalid or inactive.");
      }
      const now = Date.now();
      if ((promo.starts_at && Date.parse(promo.starts_at) > now) ||
          (promo.ends_at && Date.parse(promo.ends_at) < now) ||
          (promo.target_phone && promo.target_phone !== phone) ||
          (promo.max_uses !== null && promo.used_count + promo.reserved_count >= promo.max_uses)) {
        throw new HttpError(400, "A promo code is expired, ineligible, or has reached its usage limit.");
      }
      promotions.push(promo);
    }
    if (promotions.length > 1 && promotions.some((promo) => !promo.combinable)) {
      throw new HttpError(400, "One or more promo codes do not allow combination.");
    }
    let amount = originalAmount;
    for (const promo of promotions) {
      if (promo.discount_type === "percent") {
        amount = Math.floor(amount * promo.discount_value / 10000);
      } else if (promo.discount_type === "fixed") {
        amount = Math.max(0, amount - promo.discount_value);
      } else if (promo.discount_type === "free") {
        amount = 0;
      }
    }
    return { amount, codes: normalizedCodes };
  }

  async function releasePayment(db, reference, status) {
    await db.batch([
      db.prepare(
        `UPDATE payments SET status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE reference = ? AND status = 'pending'`
      ).bind(status, reference),
      db.prepare("DELETE FROM promo_reservations WHERE reference = ?").bind(reference)
    ]);
  }

  async function completePaidPayment(env, reference) {
    const payment = await first(env.DB,
      "SELECT reference, phone, semester_id, status FROM payments WHERE reference = ?",
      reference
    );
    if (!payment) throw new HttpError(404, "The payment reference was not found.");
    if (payment.status !== "paid") {
      throw new HttpError(409, "The payment has not been verified.");
    }
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO passes (id, phone, semester_id, source, payment_reference)
         SELECT ?, phone, semester_id,
                CASE WHEN amount_pesewas = 0 THEN 'promo' ELSE 'paystack' END,
                reference
         FROM payments WHERE reference = ? AND status = 'paid'`
      ).bind(crypto.randomUUID(), reference),
      env.DB.prepare(
        `INSERT OR IGNORE INTO promo_redemptions (reference, code, phone)
         SELECT r.reference, r.code, p.phone
         FROM promo_reservations r JOIN payments p ON p.reference = r.reference
         WHERE r.reference = ? AND p.status = 'paid'`
      ).bind(reference),
      env.DB.prepare("DELETE FROM promo_reservations WHERE reference = ?").bind(reference)
    ]);
  }

  async function notifyPayment(env, reference) {
    const claim = await env.DB.prepare(
      `UPDATE payments SET notification_status = 'sending', updated_at = CURRENT_TIMESTAMP
       WHERE reference = ? AND status = 'paid'
         AND (
           notification_status IN ('pending', 'failed') OR
           (notification_status = 'sending' AND updated_at <= datetime('now', '-10 minutes'))
         )`
    ).bind(reference).run();
    if (!claim.meta || claim.meta.changes !== 1) return;
    try {
      const payment = await first(env.DB,
        `SELECT p.phone, s.label, s.start_date, s.end_date, s.timezone
         FROM payments p JOIN semester_calendar s ON s.id = p.semester_id
         WHERE p.reference = ?`,
        reference
      );
      if (!payment) throw new HttpError(500, "The paid payment has no semester record.");
      const today = localDate(new Date(), payment.timezone);
      if (payment.start_date > today) {
        await sendConfigured(env, payment.phone, "pass_scheduled", {
          semester: payment.label,
          start_date: payment.start_date,
          expiry_date: payment.end_date
        });
      } else {
        await sendConfigured(env, payment.phone, "payment_success", {
          semester: payment.label,
          expiry_date: payment.end_date
        });
      }
      await env.DB.prepare(
        "UPDATE payments SET notification_status = 'sent', updated_at = CURRENT_TIMESTAMP WHERE reference = ?"
      ).bind(reference).run();
    } catch (error) {
      await env.DB.prepare(
        "UPDATE payments SET notification_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE reference = ?"
      ).bind(reference).run();
      throw error;
    }
  }

  async function retryPaymentNotifications(env) {
    const payments = await all(env.DB,
      `SELECT reference FROM payments
       WHERE status = 'paid' AND (
         notification_status IN ('pending', 'failed') OR
         (notification_status = 'sending' AND updated_at <= datetime('now', '-10 minutes'))
       )
       ORDER BY created_at LIMIT 100`
    );
    let sent = 0;
    for (const payment of payments) {
      try {
        await notifyPayment(env, payment.reference);
        sent += 1;
      } catch (error) {
        console.error("Payment confirmation retry failed:", payment.reference, error.message);
      }
    }
    return sent;
  }

  async function verifyPaystackTransaction(env, reference) {
    if (!env.PAYSTACK_SECRET_KEY) throw new HttpError(503, "Paystack is not configured yet.");
    const response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` } }
    );
    const result = await response.json();
    if (!response.ok || !result.status || !result.data) {
      console.error("Paystack verification failed:", response.status);
      throw new HttpError(502, "Paystack could not verify the transaction.");
    }
    return result.data;
  }

  async function verifyAndCompletePayment(env, reference) {
    const payment = await first(env.DB,
      "SELECT * FROM payments WHERE reference = ?",
      reference
    );
    if (!payment) throw new HttpError(404, "The payment reference was not found.");
    if (payment.status === "paid") {
      await completePaidPayment(env, reference);
      await notifyPayment(env, reference);
      return true;
    }
    if (payment.status !== "pending") return false;
    const transaction = await verifyPaystackTransaction(env, reference);
    const matches = transaction.reference === payment.reference &&
      transaction.status === "success" &&
      transaction.amount === payment.amount_pesewas &&
      transaction.currency === "GHS" &&
      (!payment.email || String(transaction.customer?.email || "").toLowerCase() === payment.email.toLowerCase());
    if (!matches) {
      console.error("Paystack transaction did not match the pending payment:", reference);
      if (transaction.status !== "success") return false;
      throw new HttpError(409, "The Paystack transaction did not match the expected payment.");
    }
    await env.DB.prepare(
      `UPDATE payments SET status = 'paid', updated_at = CURRENT_TIMESTAMP
       WHERE reference = ? AND status = 'pending'`
    ).bind(reference).run();
    await completePaidPayment(env, reference);
    await notifyPayment(env, reference);
    return true;
  }

  async function handlePaystackWebhook(request, env) {
    if (!env.PAYSTACK_SECRET_KEY) throw new HttpError(503, "Paystack is not configured yet.");
    const rawBody = new Uint8Array(await request.arrayBuffer());
    const signature = request.headers.get("x-paystack-signature") || "";
    if (!(await verifyHmac(env.PAYSTACK_SECRET_KEY, rawBody, signature, "SHA-512"))) {
      throw new HttpError(401, "The Paystack webhook signature is invalid.");
    }
    let event;
    try {
      event = JSON.parse(new TextDecoder().decode(rawBody));
    } catch {
      throw new HttpError(400, "The Paystack webhook body is invalid.");
    }
    const reference = event?.data?.reference;
    if (typeof reference !== "string" || !reference) {
      throw new HttpError(400, "The Paystack webhook has no transaction reference.");
    }
    const eventId = `paystack:${event.event || "unknown"}:${reference}`;
    const alreadyHandled = await first(env.DB, "SELECT event_id FROM webhook_events WHERE event_id = ?", eventId);
    if (alreadyHandled) return;
    if (event.event === "charge.success") {
      const completed = await verifyAndCompletePayment(env, reference);
      if (!completed) throw new HttpError(503, "Paystack has not confirmed the transaction yet.");
    } else if (event.event === "charge.failed") {
      const payment = await first(env.DB, "SELECT phone, status FROM payments WHERE reference = ?", reference);
      if (payment?.status === "pending") {
        await releasePayment(env.DB, reference, "failed");
        await sendConfigured(env, payment.phone, "payment_failed");
      }
    }
    await env.DB.prepare(
      "INSERT OR IGNORE INTO webhook_events (event_id, provider) VALUES (?, 'paystack')"
    ).bind(eventId).run();
  }

  async function verifyHmac(secret, rawBody, received, hashName) {
    if (!secret || !received) return false;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: hashName },
      false,
      ["sign"]
    );
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, rawBody));
    const expected = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const normalized = received.replace(/^sha256=/i, "").toLowerCase();
    if (normalized.length !== expected.length) return false;
    let difference = 0;
    for (let index = 0; index < expected.length; index += 1) {
      difference |= expected.charCodeAt(index) ^ normalized.charCodeAt(index);
    }
    return difference === 0;
  }

  function jsonResponse(status, value) {
    return new Response(JSON.stringify(value), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  function requireDatabase(env) {
    if (!env.DB) throw new HttpError(503, "The bot database is not configured.");
  }

  async function requireAdminBridge(request, env) {
    const expected = env.BOT_ADMIN_API_SECRET;
    const received = request.headers.get("x-scode-admin-secret") || "";
    if (!expected || received.length !== expected.length) {
      throw new HttpError(401, "Administrator sign-in is required.");
    }
    let difference = 0;
    for (let index = 0; index < expected.length; index += 1) {
      difference |= expected.charCodeAt(index) ^ received.charCodeAt(index);
    }
    if (difference !== 0) throw new HttpError(401, "Administrator sign-in is required.");
  }

  function getGithubSettings(env) {
    const owner = env.QUESTION_GITHUB_OWNER;
    const repository = env.QUESTION_GITHUB_REPOSITORY;
    const branch = env.QUESTION_GITHUB_BRANCH;
    const root = env.QUESTION_ROOT;
    if (![owner, repository, branch, root].every((value) => typeof value === "string" && value.trim())) {
      throw new HttpError(503, "The question-library source is not configured.");
    }
    return { owner, repository, branch, root };
  }

  function rawGithubUrl(owner, repository, branch, path) {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/${encodeURIComponent(branch)}/${encodedPath}`;
  }

  async function syncQuestionIndex(env) {
    const source = getGithubSettings(env);
    const endpoint = `https://api.github.com/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repository)}/git/trees/${encodeURIComponent(source.branch)}?recursive=1`;
    const response = await fetch(endpoint, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "SCodeWhatsAppBot/1.0"
      }
    });
    if (!response.ok) {
      console.error("Question-library index request failed:", response.status);
      throw new HttpError(502, "GitHub could not provide the question catalogue.");
    }
    const tree = await response.json();
    if (tree.truncated || !Array.isArray(tree.tree) || typeof tree.sha !== "string") {
      throw new HttpError(502, "GitHub returned an incomplete question catalogue.");
    }
    const prefix = `${source.root}/`;
    const entries = tree.tree.filter((entry) =>
      entry.type === "blob" &&
      entry.path.startsWith(prefix) &&
      /\.pdf$/i.test(entry.path) &&
      typeof entry.sha === "string"
    );
    if (!entries.length) throw new HttpError(404, "No PDF papers were found in the configured question-library folder.");
    const statements = entries.map((entry) => {
      const path = entry.path;
      const parts = path.split("/");
      const fileName = parts[parts.length - 1];
      const level = parts.find((part) => /^Level\s+\d+$/i.test(part)) || null;
      const semester = parts.find((part) => /^Semester\s+[12]$/i.test(part)) || null;
      const isQuiz = parts.slice(0, -1).some((part) => part.toLowerCase() === "quiz");
      const programParts = parts.slice(3, -1).filter((part) => part.toLowerCase() !== "quiz");
      const program = programParts.join(" / ") || null;
      return env.DB.prepare(
        `INSERT INTO papers
         (path, name, level, semester, program, category, blob_sha, pdf_url, index_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           name = excluded.name,
           level = excluded.level,
           semester = excluded.semester,
           program = excluded.program,
           category = excluded.category,
           blob_sha = excluded.blob_sha,
           pdf_url = excluded.pdf_url,
           index_version = excluded.index_version,
           updated_at = CURRENT_TIMESTAMP`
      ).bind(
        path,
        fileName,
        level,
        semester,
        program,
        isQuiz ? "quiz" : "exam",
        entry.sha,
        rawGithubUrl(source.owner, source.repository, source.branch, path),
        tree.sha
      );
    });
    for (let offset = 0; offset < statements.length; offset += 75) {
      await env.DB.batch(statements.slice(offset, offset + 75));
    }
    await env.DB.prepare("DELETE FROM papers WHERE index_version <> ?").bind(tree.sha).run();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('question_index_version', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
      ).bind(tree.sha),
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('question_index_count', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
      ).bind(String(entries.length))
    ]);
    return { count: entries.length, version: tree.sha };
  }

  async function auditAdmin(env, action, details = {}) {
    await env.DB.prepare(
      "INSERT INTO admin_audit (id, actor, action, details_json) VALUES (?, 'existing-cms-admin', ?, ?)"
    ).bind(crypto.randomUUID(), action, JSON.stringify(details)).run();
  }

  function boolField(value, field) {
    if (typeof value !== "boolean") throw new HttpError(400, `${field} must be enabled or disabled.`);
    return value ? "1" : "0";
  }

  async function getDashboard(env) {
    const [settings, messages, semesters, promos, paperCount, premiumPassRows, paymentSummary] = await Promise.all([
      loadSettings(env.DB),
      all(env.DB, "SELECT key, body FROM messages ORDER BY key"),
      all(env.DB, "SELECT * FROM semester_calendar ORDER BY start_date"),
      all(env.DB, "SELECT * FROM promo_codes ORDER BY code"),
      first(env.DB, "SELECT COUNT(*) AS count FROM papers"),
      all(env.DB,
        `SELECT p.phone, p.source, p.created_at, s.label, s.start_date, s.end_date, s.timezone,
                COALESCE(payment_totals.paid_amount_pesewas, 0) AS paid_amount_pesewas,
                COALESCE(payment_totals.paid_payments, 0) AS paid_payments
         FROM passes p
         JOIN semester_calendar s ON s.id = p.semester_id
         LEFT JOIN (
           SELECT phone, SUM(amount_pesewas) AS paid_amount_pesewas, COUNT(*) AS paid_payments
           FROM payments
           WHERE status = 'paid' AND amount_pesewas > 0
           GROUP BY phone
         ) payment_totals ON payment_totals.phone = p.phone
         WHERE p.status = 'active'
         ORDER BY p.created_at DESC`
      ),
      first(env.DB,
        `SELECT COUNT(*) AS paid_payments, COUNT(DISTINCT phone) AS paying_users,
                COALESCE(SUM(amount_pesewas), 0) AS paid_amount_pesewas
         FROM payments
         WHERE status = 'paid' AND amount_pesewas > 0`
      )
    ]);
    const premium = summarizePremiumAnalytics(premiumPassRows, paymentSummary);
    const price = settings.price_pesewas ? Number(settings.price_pesewas) : null;
    const calendarReady = Boolean(await saleSemester(env.DB));
    return {
      settings: {
        botEnabled: settings.bot_enabled !== "0",
        checkoutEnabled: settings.checkout_enabled === "1",
        allowPromoCombinations: settings.allow_promo_combinations === "1",
        aiSolverEnabled: settings.ai_solver_enabled === "1",
        calendarReady,
        priceGhs: Number.isSafeInteger(price) ? `${Math.floor(price / 100)}.${String(price % 100).padStart(2, "0")}` : "",
        timezone: settings.timezone || "Africa/Accra",
        websiteUrl: settings.website_url || "",
        indexVersion: settings.question_index_version || "",
        indexCount: Number(settings.question_index_count || 0)
      },
      messages: Object.fromEntries(messages.map((row) => [row.key, row.body])),
      messageKeys: MESSAGE_KEYS,
      semesters,
      promos: promos.map((promo) => ({
        ...promo,
        discountValue: promo.discount_type === "fixed"
          ? `${Math.floor(promo.discount_value / 100)}.${String(promo.discount_value % 100).padStart(2, "0")}`
          : promo.discount_type === "percent"
            ? `${Math.floor(promo.discount_value / 100)}.${String(promo.discount_value % 100).padStart(2, "0")}`
            : "",
        active: Boolean(promo.active),
        combinable: Boolean(promo.combinable)
      })),
      overview: {
        papers: paperCount?.count || 0,
        passes: premium.activePasses,
        paidPayments: premium.paidPayments
      },
      premium,
      whatsappReady: Boolean(
        env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID &&
        env.WHATSAPP_VERIFY_TOKEN && metaAppSecret(env) &&
        env.WHATSAPP_API_VERSION
      ),
      paystackReady: Boolean(env.PAYSTACK_SECRET_KEY && env.PAYMENT_CALLBACK_URL),
      priceReady: Number.isSafeInteger(price) && price >= 100,
      renewalTemplateReady: Boolean(
        env.WHATSAPP_RENEWAL_TEMPLATE_NAME && env.WHATSAPP_RENEWAL_TEMPLATE_LANGUAGE
      )
    };
  }

  async function saveSettings(env, body) {
    if (!body || typeof body !== "object") throw new HttpError(400, "Settings are required.");
    const current = await loadSettings(env.DB);
    const entries = [];
    if ("botEnabled" in body) entries.push(["bot_enabled", boolField(body.botEnabled, "Bot status")]);
    if ("checkoutEnabled" in body) {
      const enabled = boolField(body.checkoutEnabled, "Checkout status");
      if (enabled === "1") {
        const price = "priceGhs" in body ? parseGhsToPesewas(body.priceGhs, 100) : Number(current.price_pesewas);
        if (!Number.isSafeInteger(price) || price < 100) {
          throw new HttpError(400, "Set a pass price of at least GH₵1.00 before enabling checkout.");
        }
        if (!env.PAYSTACK_SECRET_KEY || !env.PAYMENT_CALLBACK_URL) {
          throw new HttpError(400, "Configure Paystack and the public payment callback URL before enabling checkout.");
        }
        if (!(await saleSemester(env.DB))) {
          throw new HttpError(400, "Add an active or upcoming semester before enabling checkout.");
        }
      }
      entries.push(["checkout_enabled", enabled]);
    }
    if ("allowPromoCombinations" in body) {
      entries.push(["allow_promo_combinations", boolField(body.allowPromoCombinations, "Promo combination setting")]);
    }
    if ("priceGhs" in body) {
      const price = String(body.priceGhs).trim() === "" ? null : parseGhsToPesewas(body.priceGhs, 100);
      if (price === null) {
        if (current.checkout_enabled === "1" && body.checkoutEnabled !== false) {
          throw new HttpError(400, "Disable checkout before clearing the pass price.");
        }
        await env.DB.prepare("DELETE FROM settings WHERE key = 'price_pesewas'").run();
      } else entries.push(["price_pesewas", String(price)]);
    }
    if ("timezone" in body) entries.push(["timezone", validateTimeZone(body.timezone)]);
    if ("websiteUrl" in body) {
      let url;
      try {
        url = new URL(body.websiteUrl);
      } catch {
        throw new HttpError(400, "Enter a valid website URL.");
      }
      if (url.protocol !== "https:" || url.username || url.password) {
        throw new HttpError(400, "The website URL must use HTTPS.");
      }
      entries.push(["website_url", url.toString()]);
    }
    const statements = entries.map(([key, value]) =>
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
      ).bind(key, value)
    );
    if (statements.length) await env.DB.batch(statements);
    await auditAdmin(env, "save-settings", Object.fromEntries(entries));
    return getDashboard(env);
  }

  function validateMessageBody(body) {
    if (typeof body !== "string" || body.length > 3000) {
      throw new HttpError(400, "Each student message must be 3,000 characters or fewer.");
    }
    for (const match of body.matchAll(/\{([^{}]+)\}/g)) {
      if (!TEMPLATE_VARIABLES.has(match[1])) {
        throw new HttpError(400, `Unknown message placeholder: {${match[1]}}.`);
      }
    }
  }

  async function saveMessages(env, messages) {
    if (!messages || typeof messages !== "object" || Array.isArray(messages)) {
      throw new HttpError(400, "Student messages are required.");
    }
    const entries = Object.entries(messages);
    if (!entries.length || entries.some(([key]) => !MESSAGE_KEYS.includes(key))) {
      throw new HttpError(400, "The message list contains an unsupported message.");
    }
    for (const [, body] of entries) validateMessageBody(body);
    await env.DB.batch(entries.map(([key, body]) =>
      env.DB.prepare(
        `INSERT INTO messages (key, body, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = CURRENT_TIMESTAMP`
      ).bind(key, body)
    ));
    await auditAdmin(env, "save-student-messages", { keys: entries.map(([key]) => key) });
    return { messages: Object.fromEntries(entries) };
  }

  async function saveSemester(env, body) {
    const id = typeof body.id === "string" && body.id ? body.id : crypto.randomUUID();
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 100) throw new HttpError(400, "Enter a semester name (up to 100 characters).");
    const startDate = validateDate(body.startDate, "Start date");
    const endDate = validateDate(body.endDate, "End date");
    if (startDate > endDate) throw new HttpError(400, "The semester end date must be on or after its start date.");
    const timeZone = validateTimeZone(body.timezone);
    const overlaps = await first(env.DB,
      `SELECT id, label FROM semester_calendar
       WHERE id <> ? AND start_date <= ? AND end_date >= ? LIMIT 1`,
      id, endDate, startDate
    );
    if (overlaps) throw new HttpError(409, `This date range overlaps ${overlaps.label}.`);
    await env.DB.prepare(
      `INSERT INTO semester_calendar (id, label, start_date, end_date, timezone, updated_at)
       VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET label = excluded.label, start_date = excluded.start_date,
         end_date = excluded.end_date, timezone = excluded.timezone, updated_at = CURRENT_TIMESTAMP`
    ).bind(id, label, startDate, endDate, timeZone).run();
    await auditAdmin(env, "save-semester", { id, label, startDate, endDate, timezone: timeZone });
    return { semester: await first(env.DB, "SELECT * FROM semester_calendar WHERE id = ?", id) };
  }

  async function deleteSemester(env, id) {
    if (typeof id !== "string" || !id) throw new HttpError(400, "Choose a semester to remove.");
    const references = await first(env.DB,
      `SELECT
         (SELECT COUNT(*) FROM passes WHERE semester_id = ?) AS passes,
         (SELECT COUNT(*) FROM payments WHERE semester_id = ?) AS payments`,
      id, id
    );
    if (!references || references.passes || references.payments) {
      throw new HttpError(409, "A semester with access or payment records cannot be removed. Edit it instead.");
    }
    await env.DB.prepare("DELETE FROM semester_calendar WHERE id = ?").bind(id).run();
    await auditAdmin(env, "delete-semester", { id });
    return { ok: true };
  }

  function parsePercentToBasisPoints(value) {
    if (typeof value !== "string" && typeof value !== "number") {
      throw new HttpError(400, "Enter a valid percentage.");
    }
    const match = String(value).trim().match(/^(100(?:\.0{1,2})?|(?:\d{1,2})(?:\.\d{1,2})?)$/);
    if (!match) throw new HttpError(400, "Enter a percentage from 0.01 to 100 with up to two decimals.");
    const parts = match[1].split(".");
    const basisPoints = Number(parts[0]) * 100 + Number((parts[1] || "").padEnd(2, "0") || 0);
    if (basisPoints < 1 || basisPoints > 10000) throw new HttpError(400, "The promo percentage must be greater than 0 and at most 100.");
    return basisPoints;
  }

  function optionalDateTime(value, label) {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw new HttpError(400, `${label} must be a valid date and time.`);
    return date.toISOString();
  }

  async function savePromo(env, body) {
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
      throw new HttpError(400, "Promo codes must contain 3–32 letters, numbers, underscores, or hyphens.");
    }
    const type = body.discountType;
    if (!["percent", "fixed", "free"].includes(type)) throw new HttpError(400, "Choose a supported discount type.");
    const value = type === "percent"
      ? parsePercentToBasisPoints(body.discountValue)
      : type === "fixed"
        ? parseGhsToPesewas(body.discountValue, 1)
        : 0;
    const startsAt = optionalDateTime(body.startsAt, "Start time");
    const endsAt = optionalDateTime(body.endsAt, "End time");
    if (startsAt && endsAt && startsAt > endsAt) throw new HttpError(400, "The promo expiry must be after its start time.");
    const maxUses = body.maxUses === null || body.maxUses === undefined || String(body.maxUses).trim() === ""
      ? null
      : Number(body.maxUses);
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10000000)) {
      throw new HttpError(400, "Maximum uses must be a positive whole number.");
    }
    const targetPhone = body.targetPhone ? normalizePhone(String(body.targetPhone)) : null;
    const active = body.active === true ? 1 : body.active === false ? 0 : null;
    const combinable = body.combinable === true ? 1 : body.combinable === false ? 0 : null;
    if (active === null || combinable === null) throw new HttpError(400, "Set the promo's active and combinable options.");
    const existing = await first(env.DB, "SELECT used_count, reserved_count FROM promo_codes WHERE code = ?", code);
    if (existing && maxUses !== null && maxUses < existing.used_count + existing.reserved_count) {
      throw new HttpError(409, "Maximum uses cannot be lower than uses already redeemed or reserved.");
    }
    await env.DB.prepare(
      `INSERT INTO promo_codes
       (code, discount_type, discount_value, scope, target_phone, active, starts_at, ends_at,
        max_uses, combinable, updated_at)
       VALUES (?, ?, ?, 'semester_pass', ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(code) DO UPDATE SET discount_type = excluded.discount_type,
         discount_value = excluded.discount_value, target_phone = excluded.target_phone,
         active = excluded.active, starts_at = excluded.starts_at, ends_at = excluded.ends_at,
         max_uses = excluded.max_uses, combinable = excluded.combinable,
         updated_at = CURRENT_TIMESTAMP`
    ).bind(code, type, value, targetPhone, active, startsAt, endsAt, maxUses, combinable).run();
    await auditAdmin(env, "save-promo", { code, type, active: Boolean(active), targetPhone });
    return { promo: await first(env.DB, "SELECT * FROM promo_codes WHERE code = ?", code) };
  }

  async function deletePromo(env, codeValue) {
    const code = typeof codeValue === "string" ? codeValue.trim().toUpperCase() : "";
    const promo = await first(env.DB, "SELECT used_count, reserved_count FROM promo_codes WHERE code = ?", code);
    if (!promo) throw new HttpError(404, "Promo code not found.");
    if (promo.used_count || promo.reserved_count) {
      await env.DB.prepare(
        "UPDATE promo_codes SET active = 0, updated_at = CURRENT_TIMESTAMP WHERE code = ?"
      ).bind(code).run();
      await auditAdmin(env, "deactivate-promo", { code });
      return { deactivated: true };
    }
    await env.DB.prepare("DELETE FROM promo_codes WHERE code = ?").bind(code).run();
    await auditAdmin(env, "delete-promo", { code });
    return { deleted: true };
  }

  async function searchUser(env, phoneValue) {
    const phone = normalizePhone(phoneValue);
    const [user, passes, payments] = await Promise.all([
      first(env.DB, "SELECT phone, email, created_at FROM users WHERE phone = ?", phone),
      all(env.DB,
        `SELECT p.id, p.status, p.source, p.created_at, p.reason, s.label, s.start_date, s.end_date
         FROM passes p JOIN semester_calendar s ON s.id = p.semester_id
         WHERE p.phone = ? ORDER BY p.created_at DESC LIMIT 25`,
        phone
      ),
      all(env.DB,
        `SELECT reference, amount_pesewas, currency, status, created_at, notification_status
         FROM payments WHERE phone = ? ORDER BY created_at DESC LIMIT 25`,
        phone
      )
    ]);
    return { phone, user, passes, payments };
  }

  async function grantPass(env, body) {
    const phone = normalizePhone(body.phone);
    const semesterId = typeof body.semesterId === "string" ? body.semesterId : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 3 || reason.length > 500) throw new HttpError(400, "Give a reason for the access override (3–500 characters).");
    const semester = await first(env.DB, "SELECT id FROM semester_calendar WHERE id = ?", semesterId);
    if (!semester) throw new HttpError(400, "Choose a semester from the calendar.");
    const existing = await first(env.DB,
      "SELECT id FROM passes WHERE phone = ? AND semester_id = ? AND status = 'active'",
      phone, semesterId
    );
    if (existing) throw new HttpError(409, "This student already has an active pass for that semester.");
    const results = await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO passes (id, phone, semester_id, source, granted_by, reason)
         VALUES (?, ?, ?, 'admin', 'existing-cms-admin', ?)`
      ).bind(crypto.randomUUID(), phone, semesterId, reason),
      env.DB.prepare(
        `INSERT INTO users (phone, updated_at) VALUES (?, CURRENT_TIMESTAMP)
         ON CONFLICT(phone) DO UPDATE SET updated_at = CURRENT_TIMESTAMP`
      ).bind(phone)
    ]);
    if (results[0]?.meta?.changes !== 1) {
      throw new HttpError(409, "This student already has an active pass for that semester.");
    }
    await auditAdmin(env, "grant-pass", { phone, semesterId, reason });
    return searchUser(env, phone);
  }

  async function revokePass(env, body) {
    const passId = typeof body.passId === "string" ? body.passId : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 3 || reason.length > 500) throw new HttpError(400, "Give a reason for revoking access (3–500 characters).");
    const pass = await first(env.DB, "SELECT phone FROM passes WHERE id = ? AND status = 'active'", passId);
    if (!pass) throw new HttpError(404, "An active pass with that ID was not found.");
    await env.DB.prepare(
      "UPDATE passes SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP, reason = ? WHERE id = ? AND status = 'active'"
    ).bind(reason, passId).run();
    await auditAdmin(env, "revoke-pass", { phone: pass.phone, passId, reason });
    return searchUser(env, pass.phone);
  }

  async function listPapers(env, search = "") {
    const pattern = `%${String(search).trim().slice(0, 100)}%`;
    return all(env.DB,
      `SELECT path, name, level, semester, program, category, contains_diagram
       FROM papers
       WHERE ? = '%%' OR name LIKE ? OR path LIKE ?
       ORDER BY level, semester, name COLLATE NOCASE LIMIT 250`,
      pattern, pattern, pattern
    );
  }

  async function setPaperDiagram(env, body) {
    if (typeof body.path !== "string" || typeof body.containsDiagram !== "boolean") {
      throw new HttpError(400, "Choose a paper and set its diagram status.");
    }
    const result = await env.DB.prepare(
      "UPDATE papers SET contains_diagram = ?, updated_at = CURRENT_TIMESTAMP WHERE path = ?"
    ).bind(body.containsDiagram ? 1 : 0, body.path).run();
    if (!result.meta || result.meta.changes !== 1) throw new HttpError(404, "Paper not found. Sync the question library.");
    await auditAdmin(env, "set-paper-diagram", { path: body.path, containsDiagram: body.containsDiagram });
    return { ok: true };
  }

  async function adminAction(env, action, payload = {}) {
    if (!action || typeof action !== "string") throw new HttpError(400, "Choose an admin action.");
    switch (action) {
      case "dashboard":
        return getDashboard(env);
      case "save-settings":
        return saveSettings(env, payload);
      case "save-messages":
        return saveMessages(env, payload.messages);
      case "reset-messages":
        await env.DB.batch([
          env.DB.prepare("DELETE FROM messages"),
          env.DB.prepare("INSERT INTO messages (key, body) SELECT key, body FROM message_defaults")
        ]);
        await auditAdmin(env, "reset-student-messages");
        return {
          messages: Object.fromEntries((await all(env.DB, "SELECT key, body FROM messages"))
            .map((row) => [row.key, row.body]))
        };
      case "save-semester":
        return saveSemester(env, payload);
      case "delete-semester":
        return deleteSemester(env, payload.id);
      case "save-promo":
        return savePromo(env, payload);
      case "delete-promo":
        return deletePromo(env, payload.code);
      case "search-user":
        return searchUser(env, payload.phone);
      case "grant-pass":
        return grantPass(env, payload);
      case "revoke-pass":
        return revokePass(env, payload);
      case "list-papers":
        return { papers: await listPapers(env, payload.search) };
      case "set-paper-diagram":
        return setPaperDiagram(env, payload);
      case "sync-questions": {
        const result = await syncQuestionIndex(env);
        await auditAdmin(env, "sync-question-library", result);
        return result;
      }
      default:
        throw new HttpError(404, "Unknown bot admin action.");
    }
  }

  async function expirePendingPayments(env) {
    const expired = await all(env.DB,
      "SELECT reference FROM payments WHERE status = 'pending' AND expires_at <= ? LIMIT 500",
      new Date().toISOString()
    );
    for (const payment of expired) await releasePayment(env.DB, payment.reference, "expired");
    return expired.length;
  }

  async function expirePasses(env) {
    const rows = await all(env.DB,
      `SELECT p.id, s.end_date, s.timezone FROM passes p
       JOIN semester_calendar s ON s.id = p.semester_id
       WHERE p.status = 'active'`
    );
    const expiredIds = rows
      .filter((row) => row.end_date < localDate(new Date(), row.timezone))
      .map((row) => row.id);
    for (let offset = 0; offset < expiredIds.length; offset += 75) {
      const batch = expiredIds.slice(offset, offset + 75);
      if (!batch.length) continue;
      const placeholders = batch.map(() => "?").join(",");
      await env.DB.prepare(
        `UPDATE passes SET status = 'expired' WHERE status = 'active' AND id IN (${placeholders})`
      ).bind(...batch).run();
    }
    return expiredIds.length;
  }

  async function sendSemesterReminders(env) {
    await env.DB.prepare(
      "DELETE FROM reminder_sends WHERE status = 'pending' AND sent_at <= datetime('now', '-15 minutes')"
    ).run();
    const semesters = await all(env.DB, "SELECT * FROM semester_calendar ORDER BY start_date");
    const now = new Date();
    const eligibleSemesters = semesters.filter((semester) => {
      const today = localDate(now, semester.timezone);
      const ageDays = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${semester.start_date}T00:00:00Z`)) / 86400000;
      return ageDays >= 0 && ageDays <= 7;
    });
    let sent = 0;
    for (const semester of eligibleSemesters) {
      const formerStudents = await all(env.DB,
        `SELECT DISTINCT p.phone
         FROM passes p JOIN semester_calendar old ON old.id = p.semester_id
         LEFT JOIN reminder_sends r ON r.phone = p.phone AND r.semester_id = ? AND r.status = 'sent'
         WHERE old.end_date < ? AND p.status = 'expired' AND r.phone IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM passes current
             WHERE current.phone = p.phone AND current.semester_id = ?
               AND current.status = 'active'
           )`,
        semester.id, semester.start_date, semester.id
      );
      for (const student of formerStudents) {
        const claim = await env.DB.prepare(
          "INSERT OR IGNORE INTO reminder_sends (phone, semester_id, status) VALUES (?, ?, 'pending')"
        ).bind(student.phone, semester.id).run();
        if (claim.meta?.changes !== 1) continue;
        try {
          await sendRenewalTemplate(env, student.phone, semester);
          await env.DB.prepare(
            "UPDATE reminder_sends SET status = 'sent', sent_at = CURRENT_TIMESTAMP WHERE phone = ? AND semester_id = ? AND status = 'pending'"
          ).bind(student.phone, semester.id).run();
          sent += 1;
        } catch (error) {
          console.error("Semester renewal reminder failed:", student.phone, semester.id, error.message);
          await env.DB.prepare(
            "DELETE FROM reminder_sends WHERE phone = ? AND semester_id = ? AND status = 'pending'"
          ).bind(student.phone, semester.id).run();
        }
      }
    }
    return sent;
  }

  async function scheduledTasks(env) {
    requireDatabase(env);
    const tasks = [
      ["pending payment expiry", () => expirePendingPayments(env)],
      ["semester pass expiry", () => expirePasses(env)],
      ["payment confirmations", () => retryPaymentNotifications(env)],
      ["renewal reminders", () => sendSemesterReminders(env)],
      ["question catalogue sync", () => syncQuestionIndex(env)]
    ];
    for (const [label, task] of tasks) {
      try {
        const result = await task();
        console.log(`Scheduled ${label} complete:`, result);
      } catch (error) {
        console.error(`Scheduled ${label} failed:`, error.message);
      }
    }
  }

  function htmlResponse(status, title, message) {
    const escaped = message.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
    return new Response(
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body><main><h1>${title}</h1><p>${escaped}</p><p>You can return to WhatsApp for the payment confirmation.</p></main></body></html>`,
      { status, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  async function paymentCallback(request, env) {
    const reference = new URL(request.url).searchParams.get("reference");
    if (!reference || reference.length > 100) return htmlResponse(400, "Payment status", "No valid payment reference was supplied.");
    try {
      const complete = await verifyAndCompletePayment(env, reference);
      return htmlResponse(200, "Payment status", complete ? "Payment verified. Your WhatsApp pass is being activated." : "Payment is not confirmed yet. Check your WhatsApp for an update.");
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) {
        return htmlResponse(error.status, "Payment status", error.message);
      }
      console.error("Payment callback failed:", error.message);
      return htmlResponse(503, "Payment status", "We could not verify the payment right now. Use the WhatsApp recovery command later.");
    }
  }

  export default {
    async fetch(request, env) {
      const url = new URL(request.url);
      try {
        requireDatabase(env);
        if (url.pathname === "/health" && request.method === "GET") {
          return jsonResponse(200, {
            ok: true,
            database: true,
            whatsappConfigured: Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_API_VERSION),
            paystackConfigured: Boolean(env.PAYSTACK_SECRET_KEY && env.PAYMENT_CALLBACK_URL)
          });
        }
        if (url.pathname === "/webhooks/whatsapp" && request.method === "GET") {
          const parameters = url.searchParams;
          const mode = parameters.get("hub.mode");
          const token = parameters.get("hub.verify_token");
          const challenge = parameters.get("hub.challenge");
          if (mode !== "subscribe" || !env.WHATSAPP_VERIFY_TOKEN ||
              token !== env.WHATSAPP_VERIFY_TOKEN || !challenge) {
            return new Response("Webhook verification failed.", { status: 403 });
          }
          return new Response(challenge, { status: 200 });
        }
        if (url.pathname === "/webhooks/whatsapp" && request.method === "POST") {
          const appSecret = metaAppSecret(env);
          if (!appSecret) throw new HttpError(503, "WhatsApp webhook verification is not configured.");
          const rawBody = new Uint8Array(await request.arrayBuffer());
          const signature = request.headers.get("x-hub-signature-256") || "";
          if (!(await verifyHmac(appSecret, rawBody, signature, "SHA-256"))) {
            throw new HttpError(401, "The WhatsApp webhook signature is invalid.");
          }
          let body;
          try {
            body = JSON.parse(new TextDecoder().decode(rawBody));
          } catch {
            throw new HttpError(400, "The WhatsApp webhook body is invalid.");
          }
          await processWhatsAppWebhook(env, body);
          return jsonResponse(200, { received: true });
        }
        if (url.pathname === "/api/paystack/webhook" && request.method === "POST") {
          await handlePaystackWebhook(request, env);
          return jsonResponse(200, { received: true });
        }
        if (url.pathname === "/payment/callback" && request.method === "GET") {
          return paymentCallback(request, env);
        }
        if (url.pathname === "/admin" && request.method === "POST") {
          await requireAdminBridge(request, env);
          let body;
          try {
            body = await request.json();
          } catch {
            throw new HttpError(400, "The admin request body is invalid.");
          }
          return jsonResponse(200, await adminAction(env, body.action, body.payload));
        }
        return jsonResponse(404, { error: "Not found." });
      } catch (error) {
        if (error instanceof HttpError) return jsonResponse(error.status, { error: error.message });
        console.error("WhatsApp bot request failed:", error);
        return jsonResponse(500, { error: "The bot could not complete the request." });
      }
    },
    scheduled(_event, env, context) {
      context.waitUntil(scheduledTasks(env));
    }
  };

  export const __test = {
    chooseSemester,
    editDistanceAtMostOne,
    formatGhs,
    normalizePhone,
    normalizeSearch,
    paginateResults,
    parseDownloadCommand,
    parseGhsToPesewas,
    parsePercentToBasisPoints,
    parseSearchFilters,
    requiresLevelSelection,
    renderTemplate,
    scorePaperMatch,
    summarizePremiumAnalytics,
    validateDate,
    verifyHmac
  };
