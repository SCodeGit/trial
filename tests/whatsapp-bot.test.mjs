import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import worker, { __test } from "../cloudflare/whatsapp-bot/src/index.mjs";

const requireWorkerDependency = createRequire(
  new URL("../cloudflare/whatsapp-bot/package.json", import.meta.url)
);
const { PDFDocument } = requireWorkerDependency("pdf-lib");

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
  assert.deepEqual(__test.parseSearchFilters("lev 200 sem 1 geograph"), {
    level: "Level 200",
    semester: "Semester 1",
    year: null,
    keywords: ["geography"]
  });
  assert.deepEqual(__test.parseSearchFilters("Geography level 300 semester 1 year 2024"), {
    level: "Level 300",
    semester: "Semester 1",
    year: "2024",
    keywords: ["geography"]
  });
  assert.deepEqual(
    __test.questionPathMetadata("University of Ghana(UG)/level 100/sem 1/All Programs/Quiz/2021 Geography.pdf"),
    {
      level: "Level 100",
      semester: "Semester 1",
      program: "All Programs",
      category: "quiz"
    }
  );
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
  assert.ok(__test.scorePaperMatch(geographyPaper, __test.parseSearchFilters("geo hist 300 sem1")) > 0);
  assert.equal(__test.requiresLevelSelection(__test.parseSearchFilters("Geography")), true);
  assert.equal(__test.requiresLevelSelection(__test.parseSearchFilters("Geography 300")), false);
  assert.equal(__test.requiresSemesterSelection(__test.parseSearchFilters("Geography 300")), true);
  assert.equal(__test.requiresSemesterSelection(__test.parseSearchFilters("Geography 300 sem 1")), false);
  assert.ok(__test.scorePaperMatch(geographyPaper, {
    level: "Level 300", semester: "Semester 1", year: null,
    subjects: ["geography", "history"], includeGeneral: false, courseCode: null, keywords: []
  }) > 0);
  assert.ok(__test.scorePaperMatch(historyPaper, {
    level: "Level 300", semester: "Semester 1", year: null,
    subjects: ["geography", "history"], includeGeneral: false, courseCode: null, keywords: []
  }) > 0);
  assert.ok(__test.scorePaperMatch({
    name: "CORE COURSE",
    program: "General CoE"
  }, {
    level: null, semester: null, year: null,
    subjects: [], includeGeneral: true, courseCode: null, keywords: []
  }) > 0);
  assert.ok(__test.scorePaperMatch({
    name: "2024 TEJS-329 Curriculum in History",
    program: "Geography and History"
  }, {
    level: null, semester: null, year: null,
    subjects: [], includeGeneral: false, courseCode: "TEJS 329", keywords: []
  }) > 0);
});

test("Gemini query parsing corrects subject typos and extracts general-course intent", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(String(url), /gemini-2\.5-flash:generateContent/);
    const request = JSON.parse(options.body);
    assert.equal(request.generationConfig.temperature, 0.1);
    assert.equal(request.generationConfig.responseMimeType, "application/json");
    assert.match(request.contents[0].parts[0].text, /geography and istory 200 and genreal course inclusive/);
    return Response.json({ candidates: [{ content: { parts: [{
      text: JSON.stringify({
        intent: "search", subjects: ["Geography", "History"], includeGeneral: true,
        level: "200", semester: null, year: null, courseCode: null, reply: null
      })
    }] } }] });
  });
  const parsed = await __test.parseQueryWithGemini(
    "geography and istory 200 and genreal course inclusive",
    { GEMINI_API_KEY: "test-key" },
    { level: null, semester: null, programme: null, lastQuery: null }
  );
  assert.deepEqual(parsed, {
    intent: "search",
    subjects: ["geography", "history"],
    includeGeneral: true,
    level: "200",
    semester: null,
    year: null,
    courseCode: null,
    reply: null
  });
});

test("WhatsApp browsing requires question type, level, semester, and exact programme", async (t) => {
  const outbound = [];
  const papers = [
    {
      path: "ug/level 300/sem 1/Geography and History/2023 Regional Geography.pdf",
      name: "2023 Regional Geography.pdf",
      level: "Level 300",
      semester: "Semester 1",
      program: "Geography and History",
      category: "exam"
    },
    {
      path: "ug/level 300/sem 1/Geography and History/2023 History Curriculum.pdf",
      name: "2023 History Curriculum.pdf",
      level: "Level 300",
      semester: "Semester 1",
      program: "Geography and History",
      category: "exam"
    },
    {
      path: "ug/level 300/sem 1/Geography and History/2023 Quiz Geography.pdf",
      name: "2023 Quiz Geography.pdf",
      level: "Level 300",
      semester: "Semester 1",
      program: "Geography and History",
      category: "quiz"
    },
    {
      path: "ug/level 300/sem 1/Basic Education/2023 English Language.pdf",
      name: "2023 English Language.pdf",
      level: "Level 300",
      semester: "Semester 1",
      program: "Basic Education",
      category: "exam"
    }
  ];
  for (let index = 0; index < 8; index += 1) {
    papers.push({
      path: `ug/level 300/sem 1/Extra Programme ${index}/2023 Extra ${index}.pdf`,
      name: `2023 Extra ${index}.pdf`,
      level: "Level 300",
      semester: "Semester 1",
      program: `Extra Programme ${index}`,
      category: "exam"
    });
  }
  const messageBodies = {
    welcome: "Welcome.",
    level_prompt: "Choose your level.",
    semester_prompt: "Choose a semester.",
    result_intro: "Found {count} matching past questions:\n{papers}\n{actions}",
    no_results: "No matching past questions."
  };
  let userState = null;
  let rateCount = 0;
  let paperSearchValues = null;
  let paperSearchRows = null;
  const settings = [{ key: "bot_enabled", value: "1" }];
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            first: async () => {
              if (query.includes("FROM user_state")) {
                return userState ? { state_json: JSON.stringify(userState) } : null;
              }
              if (query.includes("FROM inbound_rate_limits")) return { message_count: rateCount };
              if (query.includes("FROM messages")) return { body: messageBodies[values[0]] };
              if (query.includes("FROM settings")) {
                const row = settings.find((setting) => setting.key === values[0]);
                return row ? { value: row.value } : null;
              }
              return null;
            },
            all: async () => {
              if (query.startsWith("SELECT key, value FROM settings")) return { results: settings };
              if (query.includes("SELECT DISTINCT program FROM papers")) {
                const [category, , level, , semester] = values;
                const programs = [...new Set(papers
                  .filter((paper) => (!category || paper.category === category) &&
                    (!level || paper.level === level) &&
                    (!semester || paper.semester === semester))
                  .map((paper) => paper.program))].sort((a, b) => a.localeCompare(b));
                return { results: programs.map((program) => ({ program })) };
              }
              if (query.includes("FROM papers")) {
                paperSearchValues = values;
                const [level, , semester, , program, , , category] = values;
                paperSearchRows = papers.filter((paper) =>
                    (!level || paper.level === level) &&
                    (!semester || paper.semester === semester) &&
                    (!program || paper.program === program) &&
                    (!category || paper.category === category)
                  );
                return { results: paperSearchRows };
              }
              return { results: [] };
            },
            run: async () => {
              if (query.startsWith("INSERT INTO inbound_rate_limits")) rateCount += 1;
              if (query.startsWith("INSERT INTO user_state")) userState = JSON.parse(values[1]);
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      const request = JSON.parse(options.body);
      assert.equal(request.generationConfig.temperature, 0.1);
      assert.equal(request.generationConfig.responseMimeType, "application/json");
      assert.match(request.contents[0].parts[0].text, /"programme":"Geography and History"/);
      assert.match(request.contents[0].parts[0].text, /"lastQuery":"Level 300 semester 1"/);
      return Response.json({ candidates: [{ content: { parts: [{
        text: JSON.stringify({
          intent: "search", subjects: ["history"], includeGeneral: false,
          level: null, semester: null, year: null, courseCode: null, reply: null
        })
      }] } }] });
    }
    outbound.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ messages: [{ id: "wamid.outbound" }] }), { status: 200 });
  });
  const env = {
    DB: db,
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-id",
    WHATSAPP_API_VERSION: "v22.0",
    GEMINI_API_KEY: "query-test-key"
  };
  const phone = "233240000001";
  const send = (id) => __test.handleUserMessage(env, id
    ? { from: phone, type: "interactive", interactive: { list_reply: { id } } }
    : { from: phone, type: "text", text: { body: "hello" } });
  const latestList = () => outbound.filter((message) => message.interactive?.type === "list").at(-1);

  await send();
  assert.deepEqual(latestList().interactive.action.sections[0].rows.map((row) => row.id), [
    "category:exam",
    "category:quiz"
  ]);
  await send("category:exam");
  assert.equal(latestList().interactive.action.sections[0].title, "Levels");
  await send("level:300");
  assert.equal(latestList().interactive.action.sections[0].title, "Semesters");
  await send("semester:1");
  const firstProgramPage = latestList().interactive.action.sections[0].rows;
  assert.equal(firstProgramPage.length, 9);
  assert.ok(firstProgramPage.every((row) => row.title !== "All programmes"));
  await send(firstProgramPage[firstProgramPage.length - 1].id);
  const secondProgramPage = latestList().interactive.action.sections[0].rows;
  const selectedProgram = secondProgramPage.find((row) => row.title === "Geography and History");
  assert.ok(selectedProgram.id.startsWith("program:select:"));
  await send(selectedProgram.id);

  assert.deepEqual(paperSearchValues, [
    "Level 300", "Level 300", "Semester 1", "Semester 1",
    "Geography and History", "Geography and History", 0, "exam", "exam"
  ]);
  assert.equal(paperSearchRows.length, 2);
  assert.equal(userState.lastSearchFilters, null);
  assert.equal(userState.lastSearchProgram, "Geography and History");
  assert.equal(userState.lastSearchCategory, "exam");
  assert.deepEqual(userState.lastResults, [
    papers[1].path,
    papers[0].path
  ]);
  const resultsText = outbound.filter((message) => message.type === "text").at(-1).text.body;
  assert.match(resultsText, /2023 Regional Geography\.pdf/);
  assert.doesNotMatch(resultsText, /2023 English Language\.pdf|2023 Quiz Geography\.pdf/);

  await __test.handleUserMessage(env, {
    from: phone, type: "text", text: { body: "only history" }
  });
  assert.equal(userState.selectedLevel, "Level 300");
  assert.equal(userState.selectedSemester, "Semester 1");
  assert.equal(userState.lastSearchProgram, "Geography and History");
  assert.deepEqual(userState.lastSearchFilters.subjects, ["history"]);
  assert.deepEqual(userState.lastResults, [papers[1].path]);
});

test("paper matching deduplicates identical filenames and only grants access by matching pass scope", async () => {
  const papers = [
    { name: "2021 Duplicate.pdf", path: "one/2021 Duplicate.pdf" },
    { name: "2021 duplicate.PDF", path: "two/2021 duplicate.PDF" },
    { name: "Different.pdf", path: "three/Different.pdf" }
  ];
  assert.deepEqual(__test.deduplicatePapers(papers).map((paper) => paper.path), [
    "one/2021 Duplicate.pdf",
    "three/Different.pdf"
  ]);

  const paper = { level: "Level 200", semester: "Semester 1" };
  const makeDb = (pass) => ({
    prepare(query) {
      return {
        bind(...values) {
          return {
            first: async () => query.includes("FROM settings")
              ? { value: "1" }
              : query.includes("FROM passes") && pass &&
                values[0] === pass.wa_id && values[1] === pass.level &&
                (values[2] === pass.semester || pass.semester === "ALL") &&
                values[3] === "2027-01-01T00:00:00.000Z"
                ? { 1: 1 }
                : null
          };
        }
      };
    }
  });
  const now = new Date("2027-01-01T00:00:00.000Z");
  assert.equal(await __test.hasPassForPaper(makeDb({
    wa_id: "233240000001", level: "200", semester: "ALL"
  }), "233240000001", paper, now), true);
  assert.equal(await __test.hasPassForPaper(makeDb({
    wa_id: "233240000001", level: "200", semester: "2"
  }), "233240000001", paper, now), false);
  assert.equal(await __test.hasPassForPaper(makeDb(null), "233240000001", paper, now), false);
  const freeDb = {
    prepare: () => ({ bind: () => ({ first: async () => ({ value: "0" }) }) })
  };
  assert.equal(await __test.hasPassForPaper(freeDb, "233240000001", paper, now), true);
  assert.equal(__test.passExpiry("2026-12-29T13:00:00.000Z", "1"), "2027-04-29T13:00:00.000Z");
  assert.equal(__test.passExpiry("2026-12-29T13:00:00.000Z", "ALL"), "2027-12-29T13:00:00.000Z");
});

test("AI solver access follows whitelist, full-level pass, free, paywall, and blocked precedence", async () => {
  const now = new Date("2027-01-01T00:00:00.000Z");
  const makeDb = ({ access = false, fullPass = false, solver = "false", paywall = "false" } = {}) => ({
    prepare(query) {
      return {
        bind(...values) {
          return {
            first: async () => {
              if (query.includes("FROM ai_access")) return access ? { 1: 1 } : null;
              if (query.includes("FROM passes")) return fullPass ? { 1: 1 } : null;
              if (query.includes("FROM settings")) {
                return { value: values[0] === "ai_solver_enabled" ? solver : paywall };
              }
              return null;
            }
          };
        }
      };
    }
  });
  const use = (options) => __test.canUseAiSolver({ DB: makeDb(options) }, "233240000001", now);

  assert.equal(await use({ access: true }), "allow");
  assert.equal(await use({ fullPass: true }), "allow");
  assert.equal(await use({ solver: "true" }), "allow");
  assert.equal(await use({ solver: "true", paywall: "true" }), "paywall");
  assert.equal(await use({}), "blocked");
});

test("completing a full-level pass grants matching AI access", async () => {
  const statements = [];
  const payment = {
    reference: "full-payment",
    phone: "233240000001",
    amount_pesewas: 1500,
    semester_id: null,
    level: "300",
    semester: "ALL",
    status: "paid",
    paid_at: "2026-12-29T12:00:00.000Z",
    created_at: "2026-12-29T11:00:00.000Z",
    pass_expires_at: null,
    product_type: "pass"
  };
  const db = {
    prepare(query) {
      return {
        query,
        values: [],
        bind(...values) { this.values = values; return this; },
        first: async () => query.includes("FROM payments") ? payment : null
      };
    },
    batch: async (batch) => {
      statements.push(...batch);
      return batch.map(() => ({ meta: { changes: 1 } }));
    }
  };
  await __test.completePaidPayment({ DB: db }, payment.reference);
  const grant = statements.find((statement) => statement.query.includes("INSERT INTO ai_access"));
  assert.ok(grant);
  assert.match(grant.query, /'full_package'/);
  assert.equal(grant.values[0], payment.phone);
  assert.equal(grant.values[2], payment.reference);
  assert.equal(grant.values[1], "2027-12-29T12:00:00.000Z");
});

test("I paid verifies the latest pending Paystack transaction", async (t) => {
  const phone = "233240000001";
  const reference = "SCPQAI-verify-test";
  const payment = {
    reference,
    phone,
    email: "student@example.com",
    amount_pesewas: 500,
    currency: "GHS",
    product_type: "ai_addon",
    level: null,
    semester: null,
    semester_id: null,
    status: "pending",
    paid_at: null,
    created_at: "2026-12-29T10:00:00.000Z",
    pass_expires_at: null
  };
  const settings = [{ key: "bot_enabled", value: "1" }];
  const grants = [];
  let paystackCalls = 0;
  const db = {
    prepare(query) {
      return {
        query,
        values: [],
        bind(...values) { this.values = values; return this; },
        first: async () => {
          if (query.includes("FROM user_state")) return null;
          if (query.includes("FROM inbound_rate_limits")) return { message_count: 1 };
          if (query.includes("FROM settings")) return { value: "1" };
          if (query.includes("FROM payments")) return payment;
          return null;
        },
        all: async () => ({ results: settings }),
        run: async () => {
          if (query.startsWith("UPDATE payments SET status = 'paid'")) payment.status = "paid";
          return { meta: { changes: 1 } };
        }
      };
    },
    batch: async (statements) => {
      for (const statement of statements) {
        if (statement.query.startsWith("UPDATE payments SET pass_expires_at")) {
          payment.pass_expires_at = statement.values[0];
        }
        if (statement.query.includes("INSERT INTO ai_access")) grants.push(statement);
      }
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).includes("/transaction/verify/")) {
      paystackCalls += 1;
      return Response.json({ status: true, data: {
        reference,
        status: "success",
        amount: 500,
        currency: "GHS",
        metadata: { wa_id: phone, type: "ai_addon" },
        customer: { email: payment.email }
      } });
    }
    sent.push(JSON.parse(options.body));
    return new Response(null, { status: 200 });
  });
  const env = {
    DB: db,
    PAYSTACK_SECRET_KEY: "test-secret",
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-id",
    WHATSAPP_API_VERSION: "v22.0"
  };
  await __test.handleUserMessage(env, {
    from: phone, type: "text", text: { body: "I paid" }
  });

  assert.equal(paystackCalls, 1);
  assert.equal(payment.status, "paid");
  assert.equal(payment.pass_expires_at, "2027-04-29T10:00:00.000Z");
  assert.equal(grants.length, 1);
  assert.match(grants[0].query, /'paystack_addon'/);
  assert.ok(sent.some((message) => message.type === "text" &&
    /AI Paper Solver access is active/.test(message.text.body)));
});

test("AI PDF solving requires a selected indexed paper with OCR data", async (t) => {
  const sent = [];
  const settings = [{ key: "bot_enabled", value: "1" }];
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            first: async () => {
              if (query.includes("FROM user_state")) return null;
              if (query.includes("FROM inbound_rate_limits")) return { message_count: 1 };
              if (query.includes("FROM papers")) {
                return { path: values[0], name: "Unindexed.pdf", blob_sha: null };
              }
              return null;
            },
            all: async () => ({ results: settings }),
            run: async () => ({ meta: { changes: 1 } })
          };
        }
      };
    }
  };
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    sent.push(JSON.parse(options.body));
    return new Response(null, { status: 200 });
  });
  const env = {
    DB: db,
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-id",
    WHATSAPP_API_VERSION: "v22.0"
  };
  await __test.handleUserMessage(env, {
    from: "233240000001",
    type: "text",
    text: { body: "What is the function of chlorophyll?" }
  });
  await __test.handleAiSolve(env, "233240000001", {
    currentPaperPath: "papers/unindexed.pdf"
  });
  assert.deepEqual(sent.map((message) => message.text.body), [
    "I can only solve indexed S-Code PQ past questions. Pick a paper from the library first.",
    "AI solving isn't ready for this paper yet. Please download the PDF above to review it."
  ]);
});

test("AI solver uses OCR once, stores the answer in D1, and sends WhatsApp-safe chunks", async (t) => {
  const answer = ("Worked solution. ".repeat(300)).trim();
  let cachedAnswer = null;
  let geminiCalls = 0;
  const sentMessages = [];
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            first: async () => {
              if (query.includes("FROM ai_access")) return { 1: 1 };
              if (query.includes("FROM papers")) {
                return { path: "papers/example.pdf", name: "Example.pdf", blob_sha: "paper-sha" };
              }
              if (query.includes("FROM ai_answers")) {
                return cachedAnswer ? { answer_text: cachedAnswer, created_at: "2027-01-01T00:00:00.000Z" } : null;
              }
              return null;
            },
            run: async () => {
              if (query.startsWith("INSERT OR IGNORE INTO ai_answers")) cachedAnswer = values[2];
              if (query.startsWith("UPDATE ai_answers")) cachedAnswer = values[0];
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (String(url).includes("/.ai-answers/")) return new Response(null, { status: 404 });
    if (String(url).includes("/.ai-cache/")) {
      return Response.json({ sha: "paper-sha", pages: [{ page: 1, text: "Question 1: Explain photosynthesis." }] });
    }
    if (String(url).includes("generativelanguage.googleapis.com")) {
      geminiCalls += 1;
      const request = JSON.parse(options.body);
      assert.match(request.contents[0].parts[0].text, /Solve question 1 only/);
      return Response.json({ candidates: [{ content: { parts: [{ text: answer }] } }] });
    }
    sentMessages.push(JSON.parse(options.body));
    return new Response(null, { status: 200 });
  });
  const env = {
    DB: db,
    GEMINI_API_KEY: "test-key",
    QUESTION_GITHUB_OWNER: "SCodeGit",
    QUESTION_GITHUB_REPOSITORY: "trial",
    QUESTION_GITHUB_BRANCH: "main",
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-id",
    WHATSAPP_API_VERSION: "v22.0"
  };
  const state = { currentPaperPath: "papers/example.pdf" };

  await __test.handleAiSolve(env, "233240000001", state, 1);
  await __test.handleAiSolve(env, "233240000001", state, 1);

  assert.equal(geminiCalls, 1);
  assert.equal(cachedAnswer, answer);
  const chunks = sentMessages.map((message) => message.text.body);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((chunk) => chunk.length < 4000));
  assert.equal(chunks.join(""), answer + answer);
});

test("interactive WhatsApp labels are truncated without changing tap IDs", () => {
  const payload = {
    interactive: {
      header: { text: "H".repeat(80) },
      body: { text: "B".repeat(1200) },
      footer: { text: "F".repeat(80) },
      action: {
        button: "A".repeat(30),
        sections: [{
          title: "S".repeat(30),
          rows: [{ id: "paper:3:2", title: "T".repeat(30), description: "D".repeat(90) }]
        }],
        buttons: [{ type: "reply", reply: { id: "checkout:level:200", title: "R".repeat(30) } }]
      }
    }
  };
  __test.limitInteractiveText(payload);
  const { interactive } = payload;
  assert.equal(interactive.header.text.length, 60);
  assert.equal(interactive.body.text.length, 1024);
  assert.equal(interactive.footer.text.length, 60);
  assert.equal(interactive.action.button.length, 20);
  assert.equal(interactive.action.sections[0].title.length, 24);
  assert.equal(interactive.action.sections[0].rows[0].title.length, 24);
  assert.equal(interactive.action.sections[0].rows[0].description.length, 72);
  assert.equal(interactive.action.sections[0].rows[0].id, "paper:3:2");
  assert.equal(interactive.action.buttons[0].reply.title.length, 20);
  assert.equal(interactive.action.buttons[0].reply.id, "checkout:level:200");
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
  assert.deepEqual(__test.parseMultiSelection("1, 3"), [1, 3]);
  assert.deepEqual(__test.parseMultiSelection("10,2"), [10, 2]);
  assert.deepEqual(__test.parseMultiSelection("1, 1"), []);
  assert.equal(__test.parseMultiSelection("4"), null);
});

test("GHS and percentage values use integer pesewas and basis points", () => {
  assert.equal(__test.parseGhsToPesewas("10.05"), 1005);
  assert.equal(__test.formatGhs(1005), "GH₵10.05");
  assert.equal(__test.parsePercentToBasisPoints("12.5"), 1250);
  assert.equal(__test.parsePercentToBasisPoints("100"), 10000);
  assert.throws(() => __test.parseGhsToPesewas("10.001"), /two decimal places/);
  assert.throws(() => __test.parsePercentToBasisPoints("0"), /greater than 0/);
});

test("timezone validation trims values and defaults blank input to Ghana time", () => {
  assert.equal(__test.validateTimeZone(" Africa/Accra "), "Africa/Accra");
  assert.equal(__test.validateTimeZone(""), "Africa/Accra");
  assert.equal(__test.validateTimeZone("   "), "Africa/Accra");
  assert.throws(() => __test.validateTimeZone("Ghana"), /valid IANA time zone/);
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
  assert.equal(__test.chooseSaleSemester(semesters, new Date("2027-04-15T12:00:00Z")).id, "s1");
  assert.equal(__test.chooseSaleSemester(semesters, new Date("2027-04-30T23:00:00Z")).id, "s1");
  assert.equal(__test.chooseSaleSemester(semesters, new Date("2027-05-01T00:00:00Z")).id, "s2");
  assert.equal(__test.chooseSaleSemester([], new Date("2027-01-01T00:00:00Z")), null);
  assert.equal(__test.chooseSaleSemester([semesters[0]], new Date("2027-02-01T12:00:00Z")).id, "s1");
});

test("overlapping active semesters are allowed and checkout chooses the one ending soonest", () => {
  const semesters = [
    {
      id: "long",
      label: "Long semester",
      start_date: "2026-12-01",
      end_date: "2027-04-30",
      timezone: "Africa/Accra"
    },
    {
      id: "short",
      label: "Short semester",
      start_date: "2026-12-28",
      end_date: "2027-03-02",
      timezone: "Africa/Accra"
    }
  ];
  assert.equal(__test.chooseSaleSemester(semesters, new Date("2026-12-30T12:00:00Z")).id, "short");
});

test("premium analytics count distinct users with active passes and keep paid totals separate", () => {
  const passes = [
    {
      phone: "233240000001",
      expires_at: "2027-04-30T23:59:59.999Z"
    },
    {
      phone: "233240000001",
      expires_at: "2027-04-29T23:59:59.999Z"
    },
    {
      phone: "233240000002",
      expires_at: "2027-04-29T23:59:59.999Z"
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
  assert.equal(__test.normalizeGhanaMobileNumber("024 000 0001"), "0240000001");
  assert.equal(__test.normalizeGhanaMobileNumber("+233 24 000 0001"), "0240000001");
  assert.equal(__test.normalizeGhanaMobileNumber("233201234567"), "0201234567");
  assert.equal(__test.normalizeGhanaMobileNumber("12345678"), null);
  assert.equal(__test.validateDate("2028-02-29", "Start date"), "2028-02-29");
  assert.throws(() => __test.validateDate("2027-02-29", "Start date"), /valid calendar date/);
});

test("promo checkout can start a direct Ghana Mobile Money charge", async (t) => {
  const outbound = [];
  const settings = [
    { key: "bot_enabled", value: "1" },
    { key: "checkout_enabled", value: "1" },
    { key: "price_pesewas", value: "500" },
    { key: "full_level_price_pesewas", value: "1500" },
    { key: "allow_promo_combinations", value: "0" }
  ];
  const promo = {
    code: "SAVE10",
    active: 1,
    scope: "semester_pass",
    starts_at: null,
    ends_at: null,
    target_phone: null,
    max_uses: null,
    used_count: 0,
    reserved_count: 0,
    combinable: 0,
    discount_type: "percent",
    discount_value: 1000
  };
  let userState = null;
  let rateCount = 0;
  const batchedStatements = [];
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            query,
            values,
            first: async () => {
              if (query.includes("FROM user_state")) {
                return userState ? { state_json: JSON.stringify(userState) } : null;
              }
              if (query.includes("FROM inbound_rate_limits")) return { message_count: rateCount };
              if (query.includes("FROM settings WHERE key")) {
                const row = settings.find((item) => item.key === values[0]);
                return row ? { value: row.value } : null;
              }
              if (query.includes("FROM settings")) return null;
              if (query.includes("FROM messages")) {
                return { body: "Promo code saved. Choose how you would like to pay to continue." };
              }
              if (query.includes("FROM passes")) return null;
              if (query.includes("FROM users")) return { email: "student@example.com" };
              if (query.includes("FROM promo_codes")) return values[0] === promo.code ? promo : null;
              return null;
            },
            all: async () => ({ results: settings }),
            run: async () => {
              if (query.startsWith("INSERT INTO inbound_rate_limits")) rateCount += 1;
              if (query.startsWith("INSERT INTO user_state")) userState = JSON.parse(values[1]);
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    },
    batch: async (statements) => {
      batchedStatements.push(...statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
  let chargePayload;
  let hostedPayload;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://api.paystack.co/charge") {
      chargePayload = JSON.parse(options.body);
      return new Response(JSON.stringify({
        status: true,
        data: { reference: chargePayload.reference, status: "pending" }
      }), { status: 200 });
    }
    if (url === "https://api.paystack.co/transaction/initialize") {
      hostedPayload = JSON.parse(options.body);
      return new Response(JSON.stringify({
        status: true,
        data: { authorization_url: "https://checkout.example/hosted" }
      }), { status: 200 });
    }
    outbound.push(JSON.parse(options.body));
    return new Response(null, { status: 200 });
  });
  const env = {
    DB: db,
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-id",
    WHATSAPP_API_VERSION: "v22.0",
    PAYSTACK_SECRET_KEY: "secret",
    PAYMENT_CALLBACK_URL: "https://bot.example/payment/callback"
  };
  const phone = "233240000001";
  const send = (id) => __test.handleUserMessage(env, id
    ? { from: phone, type: "interactive", interactive: { list_reply: { id } } }
    : { from: phone, type: "text", text: { body: id } });

  await send("checkout:semester:200:1");
  let rows = outbound.at(-1).interactive.action.sections[0].rows;
  assert.ok(rows.some((row) => row.id === "pay:momo"));
  assert.ok(rows.some((row) => row.id === "promo:enter"));

  await send("promo:enter");
  await send("SAVE10");
  assert.equal(userState.promoCodes[0], "SAVE10");
  rows = outbound.at(-1).interactive.action.sections[0].rows;
  assert.equal(rows[0].id, "pay:link");
  assert.match(rows[1].description, /GH₵4\.50/);

  await send("pay:momo");
  assert.equal(outbound.at(-1).interactive.type, "button");
  assert.ok(outbound.at(-1).interactive.action.buttons.some((button) =>
    button.reply.id === "momo:number:whatsapp"
  ));
  await send("momo:number:other");
  await send("+233 24 000 0001");
  rows = outbound.at(-1).interactive.action.sections[0].rows;
  assert.deepEqual(rows.map((row) => row.id), [
    "momo:network:mtn",
    "momo:network:vod",
    "momo:network:tgo"
  ]);
  await send("momo:network:mtn");

  assert.equal(chargePayload.amount, 450);
  assert.equal(chargePayload.currency, "GHS");
  assert.equal(chargePayload.email, "student@example.com");
  assert.deepEqual(chargePayload.metadata, {
    wa_id: phone,
    level: "200",
    semester: "1"
  });
  assert.deepEqual(chargePayload.mobile_money, {
    phone: "0240000001",
    provider: "mtn"
  });
  assert.ok(batchedStatements.some((statement) =>
    statement.query.startsWith("INSERT INTO payments") &&
    statement.values[0] === chargePayload.reference
  ));
  assert.match(outbound.at(-1).text.body, /PIN prompt/);
  assert.equal(userState.awaitingMomoPhone, false);

  await send("pay:link");
  assert.equal(hostedPayload.callback_url, "https://bot.example/payment/callback");
  assert.equal(hostedPayload.currency, "GHS");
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

test("incoming webhook messages are acknowledged asynchronously and duplicate IDs are ignored", async () => {
  const secret = "meta-app-secret";
  const bytes = new TextEncoder().encode(JSON.stringify({
    entry: [{
      changes: [{
        value: {
          messages: [{ id: "wamid.test-1", from: "233240000001", type: "image" }]
        }
      }]
    }]
  }));
  const key = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = new Uint8Array(await webcrypto.subtle.sign("HMAC", key, bytes));
  const signature = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const processed = new Set();
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            run: async () => {
              if (query.startsWith("INSERT INTO processed_messages")) {
                if (processed.has(values[0])) return { meta: { changes: 0 } };
                processed.add(values[0]);
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const env = { DB: db, META_APP_SECRET: secret };
  const tasks = [];
  const send = () => worker.fetch(new Request("https://bot.example/webhooks/whatsapp", {
    method: "POST",
    headers: { "x-hub-signature-256": `sha256=${signature}` },
    body: bytes
  }), env, { waitUntil: (task) => tasks.push(task) });
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);
  assert.equal(tasks.length, 2);
  await Promise.all(tasks);
  assert.equal(processed.size, 1);
});

test("WhatsApp inbound limiter permits ten messages per phone per minute", async () => {
  const counts = new Map();
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            run: async () => {
              const [phone, windowStart] = values;
              const prior = counts.get(phone);
              counts.set(phone, {
                windowStart,
                messageCount: prior?.windowStart === windowStart ? prior.messageCount + 1 : 1
              });
              return { meta: { changes: 1 } };
            },
            first: async () => ({ message_count: counts.get(values[0]).messageCount })
          };
        }
      };
    }
  };
  const start = 1_800_000_000_000;
  for (let index = 0; index < 10; index += 1) {
    await __test.enforceMessageRateLimit(db, "233240000001", start);
  }
  await assert.rejects(
    __test.enforceMessageRateLimit(db, "233240000001", start),
    /Too many messages/
  );
  await __test.enforceMessageRateLimit(db, "233240000002", start);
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

test("public homepage settings keep the WhatsApp button hidden unless CMS enables it", async () => {
  for (const [storedValue, expected] of [[null, false], ["1", true], ["0", false]]) {
    const db = {
      prepare() {
        return {
          bind(key) {
            return {
              first: async () => key === "website_whatsapp_cta_enabled" && storedValue !== null
                ? { value: storedValue }
                : null
            };
          }
        };
      }
    };
    const response = await worker.fetch(new Request("https://bot.example/public-settings", {
      headers: { Origin: "https://scode-pq.thevaltiss.com" }
    }), { DB: db });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://scode-pq.thevaltiss.com");
    assert.deepEqual(await response.json(), { showWhatsAppButton: expected });
  }
});

test("admin pass grants need no supplied reason and record a fixed private audit reason", async () => {
  const statements = [];
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          const statement = { query, values };
          statements.push(statement);
          return {
            ...statement,
            first: async () => query.includes("FROM passes")
              ? null
              : query.includes("FROM users")
                ? null
                : null,
            all: async () => ({ results: [] }),
            run: async () => ({ meta: { changes: 1 } })
          };
        }
      };
    },
    batch: async () => [{ meta: { changes: 1 } }, { meta: { changes: 1 } }]
  };
  const response = await worker.fetch(new Request("https://bot.example/admin", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-scode-admin-secret": "admin-secret"
    },
    body: JSON.stringify({
      action: "grant-pass",
      payload: { phone: "233209883339", level: "200", semester: "1" }
    })
  }), { DB: db, BOT_ADMIN_API_SECRET: "admin-secret" });

  assert.equal(response.status, 200);
  const passInsert = statements.find((statement) => statement.query.includes("INSERT INTO passes"));
  assert.equal(passInsert.values[5], "Manual Super Admin grant");
  const auditInsert = statements.find((statement) => statement.query.includes("INSERT INTO admin_audit"));
  const audit = JSON.parse(auditInsert.values[2]);
  assert.deepEqual({ ...audit, expiresAt: undefined }, {
    phone: "233209883339",
    level: "200",
    semester: "1",
    expiresAt: undefined,
    reason: "Manual Super Admin grant"
  });
  assert.equal(Date.parse(audit.expiresAt) > Date.now(), true);
});

test("PDF download route proxies indexed papers with safe attachment headers", async () => {
  const path = "University of Ghana(UG)/Level 300/Semester 1/Geography and History/2024 TEJS 223.pdf";
  const paper = { path, name: '2024 TEJS "Geography".PDF' };
  const db = {
    prepare(query) {
      return {
        bind(value) {
          return {
            first: async () => query.includes("FROM papers") && value === path
              ? paper
              : query.includes("FROM settings")
                ? { value: "0" }
                : null
          };
        }
      };
    }
  };
  const originalFetch = globalThis.fetch;
  let requestedUrl;
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return new Response(new Uint8Array([37, 80, 68, 70]), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "inline"
      }
    });
  };

  try {
    const requestUrl = new URL("https://bot.example/download");
    requestUrl.searchParams.set("path", path);
    const response = await worker.fetch(new Request(requestUrl), {
      DB: db,
      QUESTION_GITHUB_OWNER: "SCodeGit",
      QUESTION_GITHUB_REPOSITORY: "trial",
      QUESTION_GITHUB_BRANCH: "main",
      QUESTION_ROOT: "University of Ghana(UG)"
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="2024 TEJS _Geography_.pdf"');
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [37, 80, 68, 70]);
    assert.equal(
      requestedUrl,
      "https://raw.githubusercontent.com/SCodeGit/trial/main/University%20of%20Ghana(UG)/Level%20300/Semester%201/Geography%20and%20History/2024%20TEJS%20223.pdf"
    );
    const downloadUrl = new URL(await __test.paperDownloadUrl(
      {
        DB: {
          prepare: () => ({ bind: () => ({ first: async () => ({ value: "0" }) }) })
        },
        WEBHOOK_URL: "https://scodepqbot.example/webhooks/whatsapp"
      },
      paper
    ));
    assert.equal(downloadUrl.origin, "https://scodepqbot.example");
    assert.equal(downloadUrl.pathname, "/download");
    assert.equal(downloadUrl.searchParams.get("path"), path);
  } finally {
    globalThis.fetch = originalFetch;
  }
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
  const body = new TextEncoder().encode('{"entry":[{"changes":[{"value":{"statuses":[{"status":"delivered"}]}}]}]}');
  const key = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = new Uint8Array(await webcrypto.subtle.sign("HMAC", key, body));
  const signature = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const tasks = [];
  const response = await worker.fetch(new Request("https://bot.example/webhooks/whatsapp", {
    method: "POST",
    headers: { "x-hub-signature-256": `sha256=${signature}` },
    body
  }), { DB: {}, META_APP_SECRET: secret }, { waitUntil: (task) => tasks.push(task) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true });
  assert.equal(tasks.length, 0);
});

test("download control switches default to enabled limits and individual PDFs", () => {
  assert.equal(__test.downloadLimitsEnabled({}), true);
  assert.equal(__test.downloadLimitsEnabled({ download_limits_enabled: "0" }), false);
  assert.equal(__test.bulkPdfMergingEnabled({}), false);
  assert.equal(__test.bulkPdfMergingEnabled({ bulk_merge_enabled: "1" }), true);
  assert.equal(__test.whatsappLocalDay(new Date("2027-01-02T23:30:00.000Z")), "2027-01-02");
});

test("download-limit toggle bypasses the free daily quota check", async () => {
  let queried = false;
  const db = {
    prepare() {
      return {
        bind() {
          return {
            first: async () => {
              queried = true;
              return { count: 3 };
            }
          };
        }
      };
    }
  };
  const papers = [{ path: "paper.pdf" }];
  assert.equal(await __test.checkDownloadLimit(db, "233240000001", papers, [false], {
    enabled: false
  }), "");
  assert.equal(queried, false);
  assert.equal(await __test.checkDownloadLimit(db, "233240000001", papers, [false], {
    enabled: true
  }), "free-daily");
});

test("premium resend limits are enforced per paper and per bulk day", async () => {
  const db = {
    prepare(query) {
      return {
        bind() {
          return {
            first: async () => ({ count: query.includes("is_bulk = 1") ? 1 : 3 })
          };
        }
      };
    }
  };
  const papers = [{ path: "paper.pdf" }];
  assert.equal(await __test.checkDownloadLimit(db, "233240000001", papers, [true], {
    enabled: true,
    isResend: true,
    isBulk: false
  }), "premium-single-resend");
  assert.equal(await __test.checkDownloadLimit(db, "233240000001", papers, [true], {
    enabled: true,
    isResend: true,
    isBulk: true
  }), "premium-bulk-resend");
});

test("paper send locks reject duplicate concurrent sends for the same student", async () => {
  const owners = new Set();
  const db = {
    prepare(query) {
      return {
        bind(phone, requestKey) {
          return {
            run: async () => {
              const key = `${phone}:${requestKey}`;
              if (query.startsWith("DELETE")) {
                owners.delete(key);
                return { meta: { changes: 1 } };
              }
              if (owners.has(key)) return { meta: { changes: 0 } };
              owners.add(key);
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  assert.equal(await __test.claimPaperSendLock(db, "233240000001", "paper.pdf"), true);
  assert.equal(await __test.claimPaperSendLock(db, "233240000001", "paper.pdf"), false);
  await db.prepare("DELETE FROM whatsapp_send_locks").bind("233240000001", "paper.pdf").run();
  assert.equal(await __test.claimPaperSendLock(db, "233240000001", "paper.pdf"), true);
});

test("eligible students can use AI chat for general questions", async (t) => {
  const sentMessages = [];
  const db = {
    prepare(query) {
      return {
        bind() {
          return {
            first: async () => query.includes("FROM ai_access") ? { 1: 1 } : null
          };
        }
      };
    }
  };
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      const request = JSON.parse(options.body);
      assert.equal(request.contents[0].parts[0].text, "Explain how rainbows form.");
      return Response.json({ candidates: [{ content: { parts: [{ text: "A rainbow forms when light refracts, reflects, and disperses in water droplets." }] } }] });
    }
    sentMessages.push(JSON.parse(options.body));
    return new Response(null, { status: 200 });
  });
  const handled = await __test.handleAiChat({
    DB: db,
    GEMINI_API_KEY: "test-key",
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-id",
    WHATSAPP_API_VERSION: "v22.0"
  }, "233240000001", "Explain how rainbows form.");
  assert.equal(handled, true);
  assert.equal(sentMessages[0].text.body, "A rainbow forms when light refracts, reflects, and disperses in water droplets.");
});

test("bulk PDF media is uploaded once and reused from cache", async (t) => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const pdfBytes = await pdf.save();
  const sentMessages = [];
  let cachedMedia = null;
  let uploads = 0;
  const db = {
    prepare(query) {
      return {
        bind(...values) {
          return {
            first: async () => {
              if (query.includes("FROM settings")) return { value: "0" };
              if (query.includes("FROM whatsapp_media_cache")) {
                return cachedMedia?.cache_key === values[0] ? cachedMedia : null;
              }
              return null;
            },
            run: async () => {
              if (query.includes("INSERT OR REPLACE INTO whatsapp_media_cache")) {
                cachedMedia = {
                  cache_key: values[0],
                  media_id: values[1],
                  file_name: values[2]
                };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith("/media")) {
      uploads += 1;
      assert.ok(options.body instanceof FormData);
      return Response.json({ id: "media-123" });
    }
    if (target.endsWith("/messages")) {
      sentMessages.push(JSON.parse(options.body));
      return new Response(null, { status: 200 });
    }
    return new Response(pdfBytes, { status: 200 });
  });
  const env = {
    DB: db,
    WEBHOOK_URL: "https://bot.example/webhooks/whatsapp",
    WHATSAPP_ACCESS_TOKEN: "token",
    WHATSAPP_PHONE_NUMBER_ID: "phone-id",
    WHATSAPP_API_VERSION: "v22.0"
  };
  const papers = [
    { path: "papers/one.pdf", name: "One.pdf", blob_sha: "one-sha" },
    { path: "papers/two.pdf", name: "Two.pdf", blob_sha: "two-sha" }
  ];
  await __test.sendBulkPapersPdf(env, "233240000001", papers);
  await __test.sendBulkPapersPdf(env, "233240000001", papers);

  assert.equal(uploads, 1);
  assert.equal(sentMessages.length, 2);
  assert.ok(sentMessages.every((message) => message.document.id === "media-123"));
});
