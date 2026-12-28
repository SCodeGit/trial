import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import worker, { __test } from "../cloudflare/whatsapp-bot/src/index.mjs";

test("search normalization accepts the blueprint's common abbreviations", () => {
  assert.equal(
    __test.normalizeSearch("goegraphy and hist lvl 300 sem1"),
    "geography and history 300 semester 1"
  );
  assert.deepEqual(__test.parseSearchFilters("geo hist 300 s1"), {
    level: "Level 300",
    semester: "Semester 1",
    year: null,
    keywords: ["geography", "history"]
  });
  assert.deepEqual(__test.parseSearchFilters("Geography level 300 semester 1 year 2024"), {
    level: "Level 300",
    semester: "Semester 1",
    year: "2024",
    keywords: ["geography"]
  });
});

test("result templates support the total count, displayed count, and access-specific actions", () => {
  assert.equal(
    __test.renderTemplate(
      "Found {count}. Showing {shown_count}:\n{papers}\n{actions}",
      { count: 12, shown_count: 10, papers: "1. Paper", actions: "Reply ALL" }
    ),
    "Found 12. Showing 10:\n1. Paper\nReply ALL"
  );
});

test("subject searches match paper titles and apply all specified filters", () => {
  const geographyPaper = {
    name: "2023 TEJS 335 REGIONAL GEOGRAPHY.pdf",
    path: "University of Ghana(UG)/Level 300/Semester 1/Geography and History/2023 TEJS 335 REGIONAL GEOGRAPHY.pdf",
    program: "Geography and History"
  };
  const historyPaper = {
    name: "2023 TEJS 329 CURRICULUM IN HISTORY.pdf",
    path: "University of Ghana(UG)/Level 300/Semester 1/Geography and History/2023 TEJS 329 CURRICULUM IN HISTORY.pdf",
    program: "Geography and History"
  };
  assert.ok(__test.scorePaperMatch(geographyPaper, __test.parseSearchFilters("Geography 300 semester 1")) > 0);
  assert.equal(__test.scorePaperMatch(historyPaper, __test.parseSearchFilters("Geography 300 semester 1")), 0);
  assert.equal(__test.scorePaperMatch(geographyPaper, __test.parseSearchFilters("Geography 300 semester 1 2024")), 0);
  assert.ok(__test.scorePaperMatch(historyPaper, __test.parseSearchFilters("geo hist 300 sem1")) > 0);
  assert.equal(__test.requiresLevelSelection(__test.parseSearchFilters("Geography")), true);
  assert.equal(__test.requiresLevelSelection(__test.parseSearchFilters("Geography 300")), false);
});

test("pagination returns stable ten-paper pages and clamps invalid page requests", () => {
  const papers = Array.from({ length: 21 }, (_, index) => `paper-${index + 1}`);
  const first = __test.paginateResults(papers, 1);
  const second = __test.paginateResults(papers, 2);
  const last = __test.paginateResults(papers, 99);
  assert.equal(first.totalPages, 3);
  assert.equal(first.results[0], "paper-1");
  assert.equal(first.results.at(-1), "paper-10");
  assert.equal(second.results[0], "paper-11");
  assert.equal(second.results.at(-1), "paper-20");
  assert.equal(last.page, 3);
  assert.deepEqual(last.results, ["paper-21"]);
});

test("download commands cover bulk, page-local paper numbers, and explicit PDF requests", () => {
  assert.equal(__test.parseDownloadCommand("download"), "all");
  assert.equal(__test.parseDownloadCommand("bulk download"), "all");
  assert.equal(__test.parseDownloadCommand("DOWNLOAD ALL"), "all");
  assert.equal(__test.parseDownloadCommand("3"), 3);
  assert.equal(__test.parseDownloadCommand("PDF 10"), 10);
  assert.equal(__test.parseDownloadCommand("download 11"), null);
});

test("GHS and percentage values use integer pesewas and basis points", () => {
  assert.equal(__test.parseGhsToPesewas("10.05"), 1005);
  assert.equal(__test.formatGhs(1005), "GH₵10.05");
  assert.equal(__test.parsePercentToBasisPoints("12.5"), 1250);
  assert.equal(__test.parsePercentToBasisPoints("100"), 10000);
  assert.throws(() => __test.parseGhsToPesewas("10.001"), /two decimal places/);
  assert.throws(() => __test.parsePercentToBasisPoints("0"), /greater than 0/);
});

test("semester selection uses configured fixed dates and chooses the next term during a break", () => {
  const semesters = [
    {
      id: "s1",
      label: "2026/2027 Semester 1",
      start_date: "2027-01-01",
      end_date: "2027-04-30",
      timezone: "Africa/Accra"
    },
    {
      id: "s2",
      label: "2026/2027 Semester 2",
      start_date: "2027-05-01",
      end_date: "2027-08-31",
      timezone: "Africa/Accra"
    }
  ];
  assert.equal(__test.chooseSemester(semesters, new Date("2027-04-15T12:00:00Z")).id, "s1");
  assert.equal(__test.chooseSemester(semesters, new Date("2027-04-30T23:00:00Z")).id, "s1");
  assert.equal(__test.chooseSemester(semesters, new Date("2027-05-01T00:00:00Z")).id, "s2");
  assert.equal(__test.chooseSemester([], new Date("2027-01-01T00:00:00Z")), null);
});

test("premium analytics count distinct users with active passes and keep paid totals separate", () => {
  const passes = [
    {
      phone: "233240000001",
      start_date: "2027-01-01",
      end_date: "2027-04-30",
      timezone: "Africa/Accra"
    },
    {
      phone: "233240000001",
      start_date: "2027-05-01",
      end_date: "2027-08-31",
      timezone: "Africa/Accra"
    },
    {
      phone: "233240000002",
      start_date: "2027-01-01",
      end_date: "2027-04-29",
      timezone: "Africa/Accra"
    }
  ];
  const analytics = __test.summarizePremiumAnalytics(
    passes,
    { paying_users: 1, paid_payments: 2, paid_amount_pesewas: 1500 },
    new Date("2027-04-30T12:00:00Z")
  );
  assert.equal(analytics.activeUsers, 1);
  assert.equal(analytics.activePasses, 1);
  assert.equal(analytics.payingUsers, 1);
  assert.equal(analytics.paidPayments, 2);
  assert.equal(analytics.paidAmountPesewas, 1500);
  assert.equal(analytics.members.length, 1);
});

test("WhatsApp identifiers and calendar dates are validated", () => {
  assert.equal(__test.normalizePhone("+233 24 123 4567"), "233241234567");
  assert.throws(() => __test.normalizePhone("0241234567"), /country code/);
  assert.equal(__test.validateDate("2028-02-29", "Start date"), "2028-02-29");
  assert.throws(() => __test.validateDate("2027-02-29", "Start date"), /valid calendar date/);
});

test("webhook signatures are checked against the exact request bytes", async () => {
  const secret = "test-secret";
  const bytes = new TextEncoder().encode('{"event":"test"}');
  const key = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const digest = new Uint8Array(await webcrypto.subtle.sign("HMAC", key, bytes));
  const signature = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  assert.equal(await __test.verifyHmac(secret, bytes, signature, "SHA-512"), true);
  assert.equal(await __test.verifyHmac(secret, new TextEncoder().encode("{}"), signature, "SHA-512"), false);
});

test("Worker health and the administrator bridge fail closed without secrets", async () => {
  const health = await worker.fetch(new Request("https://bot.example/health"), { DB: {} });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), {
    ok: true,
    database: true,
    whatsappConfigured: false,
    paystackConfigured: false
  });

  const admin = await worker.fetch(new Request("https://bot.example/admin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "dashboard", payload: {} })
  }), { DB: {} });
  assert.equal(admin.status, 401);
});

test("WhatsApp webhook verification requires the configured verify token", async () => {
  const valid = await worker.fetch(new Request(
    "https://bot.example/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=expected&hub.challenge=abc123"
  ), { DB: {}, WHATSAPP_VERIFY_TOKEN: "expected" });
  assert.equal(valid.status, 200);
  assert.equal(await valid.text(), "abc123");

  const invalid = await worker.fetch(new Request(
    "https://bot.example/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123"
  ), { DB: {}, WHATSAPP_VERIFY_TOKEN: "expected" });
  assert.equal(invalid.status, 403);
});

test("WhatsApp webhook accepts META_APP_SECRET for signed callbacks", async () => {
  const secret = "meta-app-secret";
  const body = new TextEncoder().encode('{"entry":[]}');
  const key = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = new Uint8Array(await webcrypto.subtle.sign("HMAC", key, body));
  const signature = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const response = await worker.fetch(new Request("https://bot.example/webhooks/whatsapp", {
    method: "POST",
    headers: { "x-hub-signature-256": `sha256=${signature}` },
    body
  }), { DB: {}, META_APP_SECRET: secret });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true });
});
