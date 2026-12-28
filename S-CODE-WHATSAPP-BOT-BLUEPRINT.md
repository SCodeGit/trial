# S-Code Past Questions WhatsApp Bot — Phase 1 Blueprint

> **Editable working document.** Replace bracketed items and review every sample message before launch. The paper names, prices, dates, URLs, account details, and promo examples below are illustrative—not verified S-Code data. The bot must use the actual published question index and server-side configuration.

## 1. Goals and boundaries

- Help students find S-Code past questions through WhatsApp using natural-language and short searches.
- Let students browse matching papers before asking them to pay for WhatsApp delivery.
- Give students with an active pass PDF delivery and pre-extracted copyable text.
- Keep the in-bot AI solver disabled in Phase 1.
- Let an authorized Super Admin edit student-facing messages in the admin portal without a code change.
- Keep the existing past-questions website available for browser search and downloads.

The bot does not replace, modify, or claim to know the website's complete paper catalogue. Search results must come from the maintained S-Code index.

## 2. Proposed architecture

- **WhatsApp:** Official WhatsApp Business Platform Cloud API, using a dedicated business number and approved webhook configuration. Do not use unofficial automation or a personal WhatsApp account.
- **Backend:** A separate Cloudflare Worker for WhatsApp webhooks, question search, payment initialization, scheduled tasks, and Paystack webhooks.
- **Database:** Cloudflare D1 for application configuration, semester calendar, payment records, passes, promo codes/redemptions, message templates, and webhook idempotency.
- **Question files:** Use the existing public `SCodeGit/trial` GitHub repository as the Phase 1 file source. Index PDFs under `University of Ghana(UG)` and use the existing `.ai-cache/<git-blob-sha>.json` files for pre-extracted text. Keep the current website and question files unchanged; R2 is not required while GitHub remains the source of truth.
- **Admin portal:** Add a Super Admin-only bot controls page linked from the existing CMS administrator area. The existing Vercel CMS session remains the login authority; the Vercel API proxies authorized bot-admin requests to the Worker using a server-only shared secret. Contributors continue to see and use their existing upload experience.
- **Existing website:** Keep `https://scode-pq.thevaltiss.com/` available. A link to filtered results can only be generated once the website's actual search URL format is confirmed.
- **Secrets:** Keep API credentials in Cloudflare Worker secrets or Vercel environment variables, never in D1 as ordinary settings, source code, or client-visible responses.

### Configuration rules

Prices, currency, semester dates, payment/paywall state, promo rules, bot lock state, and student-facing message content are configured in the Super Admin portal and enforced by the Worker. Payment and access decisions are made on the server; never trust a price, payment status, or pass claim supplied by a student or client.

Use secrets for `PAYSTACK_SECRET_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, and the shared `BOT_ADMIN_API_SECRET`. The webhook verification token is separate from the WhatsApp access token. Configure the WhatsApp phone-number ID, supported Graph API version, public Paystack callback URL, and approved reminder-template name/language as environment values. Do not configure a Gemini key in Phase 1.

## 3. Student experience

### 3.1 Welcome and search guidance

On a greeting or first interaction, show the welcome message configured in the admin portal. For other unrecognized input, show the configured help message and preserve the student's ability to search; do not repeatedly send a long welcome message for every valid search.

**Editable welcome-message draft:**

> Welcome to S-Code Past Questions!  
> Tell me what paper you need. For example:  
> `Geography level 300 semester 1`  
> `geo hist 300 s1`  
> `EDU 301 2024`  
> You can also choose a level below.

Offer levels 100, 200, 300, and 400 using a WhatsApp list or another supported interaction. WhatsApp reply-button messages support at most three buttons, so do not put all four levels in one reply-button message. After a level is selected, offer Semester 1 or Semester 2.

All sample wording above is editable in the admin portal.

### 3.2 Search and normalization

Normalize case, whitespace, common abbreviations, and known spelling variants before searching the canonical index. Examples to consider:

- `geo`, `geog` → Geography
- `hist` → History
- `edu` → Education
- `100`, `l100`, `lvl 100`, `year 1` → Level 100
- `s1`, `sem 1`, `sem1`, `first` → Semester 1
- `s2`, `sem 2`, `sem2`, `second` → Semester 2

These are candidate aliases, not a complete or authoritative subject list. Maintain aliases in data/configuration where practical, and do not silently turn an ambiguous query into a wrong result. Ask a short follow-up when the search cannot confidently identify the subject, level, or semester.

The exact `index.json` schema and the current catalogue must be confirmed before implementation. Search results should include only verified index records.

### 3.3 Results and access gate

Show the matching paper titles and years, then check the sender's normalized WhatsApp number against the server-side pass record.

To keep chat delivery bounded, display at most 10 papers per search and state both the total matches and how many are shown. `ALL` sends all papers in the current displayed batch; students narrow/refine the query for another batch. Never claim that an unshown paper was included in a download.

**Illustrative result format (papers are placeholders):**

> Found [count] past questions for [subject] — Level [level], Semester [semester].  
> 1. [Paper code] — [Title] ([year])  
> 2. [Paper code] — [Title] ([year])

#### No active pass

Show the result list and two choices:

1. **Unlock WhatsApp delivery:** Show the current server-configured price and a Paystack checkout link. Provide a separate promo-code path if enabled.
2. **Download free on the website:** Link to the website or a verified filtered-results URL. Until that URL format is confirmed, use the general website URL rather than inventing a deep link.

**Editable paywall-message draft:**

> Want these papers sent here on WhatsApp? Unlock a [pass duration] pass for [configured price].  
> Or download available papers free on our website: [configured website link].  
> Have a promo code? Reply `PROMO [code]`.

Do not send paid PDFs before access is granted.

#### Active pass

Offer a bulk-download action and per-paper actions. The current WhatsApp text commands are `ALL`, `PDF 1`, and `TEXT 1` (using the displayed paper number):

- **Download all ([count] PDFs)**
- For each paper: **Download PDF** and **Get Copyable Text**

The Meta AI handoff follows the copyable text, not the initial search results.

WhatsApp document messages are sent individually. Send bulk files sequentially, handle delivery failures and platform limits explicitly, and provide a safe download link or explain which files could not be delivered when applicable. Do not promise one multi-file attachment if the platform does not support it.

### 3.4 Copyable text and Meta AI handoff

- Serve pre-extracted, reviewed text stored with the paper. Do not run live OCR from the webhook.
- Label the action **Get Copyable Text**; do not expose internal processing terminology to students.
- Mark missing diagrams/maps/charts with a clear note, for example: `[This question includes a diagram. Download the PDF to view it.]`
- After sending the text, show an editable optional handoff message, such as:  
  `Want help answering these questions? If Meta AI is available in your WhatsApp, copy or forward the questions to it.`
- Do not promise that Meta AI is available to every student, or that it can be messaged from every account/region. Provide a neutral fallback such as consulting a teacher or using another permitted study resource.

### 3.5 AI solver

The in-bot Gemini solver is out of scope for Phase 1 and must remain disabled server-side. If introduced later, require an explicit admin setting, access rules, cost controls, rate limits, and a reviewed system prompt. A UI toggle alone must not enable a solver that is not implemented or configured.

## 4. Payments, passes, and promotions

### 4.1 Paystack checkout

1. The server loads the current price and payment settings. It validates any promo code's status, scope, expiry, remaining uses, and eligibility.
2. Convert the configured GHS amount to pesewas using integer arithmetic (for example, GH₵10.00 is 1,000 pesewas). Reject invalid or out-of-range configuration.
3. For a non-zero amount, create a unique reference and persist a pending payment record before initializing Paystack. Bind the purchase to the requesting WhatsApp number. Collect any checkout fields Paystack requires; do not assume the student's WhatsApp number is their email address.
4. Send the student the hosted checkout URL. A return/callback page can report status, but a browser redirect by itself must not grant access.
5. Grant the pass only after server-side verification of a successful transaction matching the stored reference, expected amount, and currency. Verify the Paystack webhook signature using the Paystack secret and the provider's documented signing procedure; process events idempotently. A server-side transaction verification/recovery endpoint may be used when needed.
6. Bind the resulting pass to the WhatsApp number associated with the pending purchase. Treat an email as a transaction field to validate when appropriate, not as the sole identity proof for the WhatsApp account.

Do not accept a client-supplied transaction status or unlock access solely because a student sent a reference. Handle duplicate webhooks, delayed events, and failed checkout attempts without issuing duplicate passes or consuming a promo more than once.

### 4.2 Fixed semester pass expiry and automation

1. **No rolling expiry:** Never calculate a pass as payment date plus a number of months. Every pass ends at the fixed end date of its assigned semester.
2. **Admin-managed calendar:** The Super Admin adds and edits semester labels, start dates, inclusive end dates, and time zones in the admin portal. Keep at least two years of dates configured. Do not place semester dates in source code or seed fake dates.
3. **Automatic assignment:** After verified payment or valid free-promo redemption, assign the pass to the currently active semester. During a break, assign it to the next upcoming semester and tell the student its start and end dates. A future pass does not grant access before its start date.
4. **No future semester:** If no future semester is configured, do not sell a pass—even if a current semester is active. Keep checkout blocked, surface an admin readiness error, and send the configured registration-closed message with the website link.
5. **Automatic expiry:** Protected requests check the semester's configured start/end dates, so access stops at the inclusive end date. A daily scheduled Worker also marks ended passes expired. Keep payment/reconciliation records.
6. **Renewal reminders:** At a new semester's start, notify each eligible student from an expired prior pass no more than once for that semester. Use only a Meta-approved WhatsApp template because the 24-hour service window may be closed. Retry transient delivery failures for a limited period; exclude students who already have a pass for the new semester. If the template is not approved/configured, do not send free-form reminders.
7. **Promo passes:** Free/100% promos use the same semester assignment and expiry rules. Promo discounts support percentage, fixed GHS, and free-pass types. Combinations are controlled by an admin setting and each code's combinable flag; when allowed, discounts apply sequentially in alphabetical code order. Usage caps account for pending reservations and increment only after a completed redemption.

The daily scheduled Worker also expires pending payment records after the configured retention period (seven days by default), releases unused promo reservations, synchronizes the question catalogue, and keeps historical payment/reconciliation records.

## 5. Super Admin portal

Every admin action that affects access, payments, or student-visible behavior must be authorized server-side. Require authentication, role checks, validation, and an audit trail. Never expose provider secrets in the portal.

Link the bot settings page from the existing CMS only after the existing CMS session reports the `admin` role. Keep the link and controls hidden from invitees, and protect every Worker admin operation through the server-side CMS API proxy; hiding the page is not an authorization boundary.

### 5.1 Editable student-facing messages

Provide an admin section such as **Student Messages** where an authorized Super Admin can edit, preview, save, and publish the text used by the bot. Message content should be stored separately from application code.

Include editable entries for:

- Welcome message and search examples
- Level/semester selection prompt
- Search help, clarification, and no-results responses
- Results heading and paywall message
- Payment instructions, pending/success/recovery/failure/expired messages
- Registration-closed and future-pass start/expiry messages
- Promo-code instructions and invalid/expired-code responses
- Pass-expiry and bot-locked responses
- Bulk-download and individual PDF delivery messages
- Copyable-text introduction and diagram warning
- Optional Meta AI handoff and its availability fallback
- General error/retry message

Use a documented set of placeholders, such as `{count}`, `{subject}`, `{level}`, `{semester}`, `{price}`, and `{website_url}`. Validate placeholders before publishing, escape untrusted student/paper data for the WhatsApp message format, and do not allow message text to alter payment or authorization logic. Include a preview with sample values and a safe way to restore the default text.

“Editable” means changing approved message content without a code deployment; it does not mean arbitrary executable templates or code.

### 5.2 Operational controls

| Control | Admin capability | Server-enforced behavior |
| --- | --- | --- |
| Bot lock | Turn normal bot interactions on/off and edit the lock reply | Check lock before normal routes; keep required payment/webhook processing available |
| WhatsApp pass sales | Enable/disable paid checkout | Reject new checkout initialization when disabled; do not revoke existing valid passes |
| AI solver | Remain disabled in Phase 1 | Reject solver requests unless the feature is implemented and explicitly enabled |
| Pass price | Set a valid GHS price | Validate on server; pending payments retain their initialized amount |
| Semester calendar | Add/edit start and inclusive end dates, timezone, and semester label | Assign current/next pass; block checkout without a future semester; expire access by date |
| Promo codes | Configure percent, fixed GHS, or free pass; expiry, cap, targeting, and combination | Revalidate server-side; reserve usage during checkout and count once after completion |
| User access | Search by normalized WhatsApp number; grant/revoke with reason | Audit the change; an access override does not issue a refund |
| Student messages | Edit, preview, and publish supported bot messages | Validate placeholders and publish only authorized content |
| Question library | Sync verified PDFs; mark papers that include diagrams | Read PDFs and pre-extracted text from the configured repository only |

Keep secrets and settlement actions out of this UI. Use Paystack's dashboard as the source of truth for charges, settlements, refunds, disputes, and reconciliation. Admin analytics from the app should be labeled as application-record counts/estimates, not confirmed settlement totals.

## 6. Operational and privacy requirements

- Verify webhook signatures and reject invalid requests.
- Make webhook and payment processing idempotent.
- Validate incoming messages and rate-limit abuse without blocking legitimate students.
- Store only information needed to search, deliver files, manage passes, and support payment reconciliation.
- Define retention and deletion rules for WhatsApp identifiers, payment records, and logs before launch.
- Avoid logging access tokens, payment secrets, full payment credentials, or unnecessary message contents.
- Monitor webhook failures, delivery failures, scheduled cleanup, and payment reconciliation; provide actionable alerts.
- Test with Paystack test mode and WhatsApp test configuration before production.

## 7. Accounts and launch prerequisites

1. Meta developer/business setup and WhatsApp Cloud API number, permissions, webhook subscription, and production access.
2. A dedicated number eligible for the intended WhatsApp Business Platform setup.
3. Paystack Ghana account and confirmed supported payment methods/settlement configuration.
4. Cloudflare account for Workers and the selected database/storage services, if using Cloudflare.
5. Repository and a verified source for the question index, PDFs, and reviewed extracted text.
6. Optional Google AI Studio setup only if a later AI solver phase is approved.
7. Optional AdSense setup for the existing website, separately from bot functionality.

## 8. Confirmed implementation choices and launch configuration

- **Hosting/database:** Cloudflare Worker and D1. GitHub is the Phase 1 file host, so R2 is not required.
- **Catalogue/text source:** `SCodeGit/trial/University of Ghana(UG)` with the existing `.ai-cache/<git-blob-sha>.json` pre-extracted text. Sync real repository files; do not invent papers, modify the existing library, or run live OCR.
- **Admin access:** Reuse the existing CMS administrator sign-in. Link bot controls only in the admin view, enforce every bot-admin action server-side, and leave invitees' contributor experience unchanged.
- **Calendar and price:** Enter actual semester dates and the GHS price in the protected admin portal. Do not seed guessed dates/prices. Keep checkout disabled until a valid price, configured Paystack, and an eligible active/upcoming semester are present.
- **Promos:** Admin-configurable percentage, fixed GHS, and free-pass codes with optional targeting, validity dates, usage caps, and controlled combinations.
- **Provider readiness:** Paystack is ready for setup; Meta WhatsApp Cloud API is not yet ready. Configure credentials and approved templates as host secrets/variables, never in chat or source.
- **Still required for production:** Actual semester calendar and timezone, pass price, Paystack secret and public HTTPS callback, WhatsApp credentials/phone-number ID/app secret, approved renewal-template name/language, and matching Vercel/Worker bridge secret.

## 9. Build prompt for a coding agent

```text
Build Phase 1 of the S-Code Past Questions WhatsApp Bot according to this blueprint.

Use the confirmed Cloudflare Worker/D1, GitHub question-source, and existing-CMS administrator choices. The actual calendar and price will be entered later in the protected admin portal; configure provider secrets in hosting and never ask for them in chat.

Requirements:
- Use the official WhatsApp Business Platform Cloud API.
- Use server-managed configuration and secrets. Never hardcode live prices, pass dates, paywall state, promo rules, or credentials.
- Keep payment/access decisions server-authoritative. Require a configured Paystack secret and public callback before enabling checkout; persist a pending payment before Paystack initialization, verify successful transactions server-side, validate signed webhooks, and make payment/webhook processing idempotent.
- Bind passes to the WhatsApp number associated with the purchase. Do not trust callbacks or student-supplied payment claims.
- Support normalized search, clarification for ambiguous queries, and verified search-index results.
- Show results before the access gate, with no more than 10 results per batch and truthful count text. Non-pass users can choose configured Paystack checkout or the verified free website link. Pass holders can request all displayed PDFs, an individual PDF, and pre-extracted copyable text.
- Send PDFs as supported WhatsApp document messages; handle delivery limits/failures honestly.
- Do not run live OCR. Include diagram notes in stored text where applicable.
- Keep the in-bot AI solver disabled and unavailable in Phase 1. The optional Meta AI handoff must not promise universal availability.
- Integrate protected bot controls into the existing CMS admin session, without changing invitee access. Support editable message templates with placeholder validation, preview/reset, and audit; keep secrets out of the UI.
- Automatically expire pending records after the configured retention period and release promo reservations; preserve records needed for reconciliation.
- Follow existing repository conventions, add focused tests for implemented behavior, and report what was tested.
```
