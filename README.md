# SCode Past Questions

This folder contains the supplied Colleges of Education past-questions website and its invite-only upload CMS. Public questions and invite records are stored in the `SCodeGit/trial` GitHub repository. The CMS uses a Vercel serverless API to keep the GitHub write token out of contributors' browsers.

## Configure Vercel

The Vercel project must deploy this repository from its root so that `/api/cms.js` and `/api/ai.js` are available. Add these environment variables to the Vercel project, then redeploy:

- `GITHUB_TOKEN`: a fine-grained GitHub token restricted to `SCodeGit/trial`, with **Contents: Read and write** permission. This token is only used by the server-side Vercel function. Never put it in website code or give it to contributors.
- `CMS_ADMIN_PASSWORD`: a strong, private password only the site administrator uses to sign in and issue invite codes.
- `CMS_SESSION_SECRET`: a private random value of at least 32 characters used to sign secure session cookies.
- `CMS_INVITE_PEPPER`: a different private random value of at least 32 characters used to protect invite-code hashes and encrypt contributor names stored in the repository. Keep it unchanged while contributor records are retained.
- `CMS_SITE_ORIGIN`: `https://scode-pq.thevaltiss.com` (update if the production site domain changes).

Generate two independent values in PowerShell with:

```powershell
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$sessionBytes = New-Object byte[] 32
$pepperBytes = New-Object byte[] 32
$rng.GetBytes($sessionBytes)
$rng.GetBytes($pepperBytes)
$sessionSecret = [Convert]::ToBase64String($sessionBytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
$invitePepper = [Convert]::ToBase64String($pepperBytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
"CMS_SESSION_SECRET=$sessionSecret"
"CMS_INVITE_PEPPER=$invitePepper"
$rng.Dispose()
```

Copy each output directly into its matching Vercel Environment Variable. Store all secrets in Vercel, not in this folder, GitHub, or chat. If a GitHub token has been shared, revoke it and create a new one before adding it to Vercel.

Optional repository settings default to the current site; override only if needed:

- `CMS_GITHUB_OWNER` (default `SCodeGit`)
- `CMS_GITHUB_REPOSITORY` (default `trial`)
- `CMS_GITHUB_BRANCH` (default `main`)

## Use the CMS

1. Open `https://trial-two-peach.vercel.app/cms` (also available as `/cms.html`).
2. The administrator signs in with `CMS_ADMIN_PASSWORD`, confirms a contributor, and creates a one-time invite code.
3. Send that code privately to the contributor. It expires after 48 hours and can be redeemed once.
4. The contributor opens the CMS on a phone, enters their name and invite code, chooses University → Question type (Exam or Quiz) → Level → Semester → Program, and uploads PDFs or photos. Exam files remain in the existing Program folder; Quiz files are stored in that Program's `Quiz` subfolder. Names are self-reported and encrypted in the public repository.
5. Uploads are committed directly to the selected GitHub folder and published immediately. Existing filenames are not overwritten.

Admins can revoke or remove named contributor sessions from the CMS. **Clear all contributor access** signs out everyone, including older unnamed sessions, and cancels unused invite codes. Contributors can rename files uploaded with a tracked session; older files can be renamed by an admin. Admins can rename any file or delete one from the current site. Deleting a file from the current branch does not erase it from prior GitHub history.

Invite-code hashes and encrypted contributor names are stored in `.cms-invites.json` in the public repository. File ownership identifiers are stored in `.cms-file-owners.json`; they contain random session identifiers, not contributor names. Contributor sessions use secure, HTTP-only cookies. The GitHub token is never returned to the browser. The CMS supports PDF, JPEG, PNG, and WebP files up to 10 MB each by encrypting temporary upload chunks before storing them as GitHub blobs, then committing the completed file to the selected folder.

Contributors can take/select page photos in the CMS and choose either one compressed PDF or separate numbered JPEG images. For either option, photos are resized and compressed on the contributor's device. PDFs selected directly for upload that exceed 3 MB are also re-rendered as compressed JPEG pages in the browser, using PDF.js; the PDF contents are not sent to a conversion service. This can reduce print clarity. If the result cannot be reduced to 3 MB or less, the original is kept. The 10 MB per-file upload limit applies to the file that is ultimately uploaded. In image mode, filenames use the entered title and page numbers in selection order; images are displayed alongside PDFs on the public page. Photos are not sent to an image-conversion service.

The public page reads folders and supported files directly from the same GitHub repository, displays images inline, and has an Exam/Quiz selector. GitHub Pages or Vercel may take a short time to display newly committed files.

## Public past-question submissions

Share `https://scode-pq.thevaltiss.com/public-upload.html` to let anyone publish PDFs or page photos without an invite. The form collects college, level, semester, programme, and Exam/Quiz category, then publishes each file directly into the selected question-library folder on the `main` branch. PDFs are watermarked on the server before publication with `SCode Past Questions` and the validated website domain from the upload request. Images are published unchanged. Duplicate filenames are rejected.

The CMS **Review public submissions** inbox remains available for submissions received before automatic publication was enabled. New public uploads do not enter that inbox.

The GitHub repository is public, so newly uploaded files become publicly accessible immediately and prior versions may remain in Git history. Do not upload confidential documents or personal information. The public uploader accepts PDF, JPEG, PNG, and WebP files up to 10 MB each. It has a best-effort limit of eight upload starts per source IP per hour per warm server instance; that in-memory limit is not a global abuse-prevention guarantee. The PDF watermark uses the active upload website domain, so update `CMS_SITE_ORIGIN` when changing the deployment's public domain.

The **Watermark past-question PDFs** GitHub Actions workflow applies the same watermark to existing PDFs in batches of 20. It runs when PDFs are pushed, once daily until the remaining batch is processed, or manually from the repository's **Actions** tab. Already-watermarked PDFs are detected and skipped. It defaults to `https://scode-pq.thevaltiss.com`; set the repository Actions variable `WATERMARK_SITE_ORIGIN` to the site's HTTPS origin when using a different domain. Update that variable when changing the site domain. Because GitHub Actions cannot read Vercel's environment variables, the workflow needs this separate setting; it processes currently unwatermarked PDFs, while PDFs already watermarked for the old domain are not rewritten.

Deploy `package.json`, `package-lock.json`, `public-upload.html`, `api/cms.js`, `cms.html`, `index.html`, `scripts/index-pdfs.js`, `scripts/pdf-watermark.js`, `scripts/watermark-pdfs.js`, and `vercel.json` together. The server-side Vercel variables listed above must already be configured, and `CMS_SITE_ORIGIN` must match the public site origin so the upload API accepts submissions.

## AI study helper

Each PDF has a **Solve with AI** button that opens a dedicated, mobile-friendly page and generates question-and-answer cards from the cached text. Students can open the original PDF from that page and check the AI-generated solutions against their course materials.

The daily GitHub Actions workflow `Index past-question PDFs` processes up to 20 uncached or changed PDFs on `main`. It extracts selectable text first and runs English Tesseract OCR locally on the GitHub runner for pages with little extracted text, scanning two pages in parallel while preserving document order. No OCR API key is needed. It saves results under `.ai-cache/`, keyed by each PDF's Git blob SHA, and `.ai-cache/manifest.json` maps each cached entry to its source filename and path. Failed PDFs are recorded in `.ai-cache/failures.json` with their latest error and attempt count, then retried on later workflow runs until successfully cached. Run the workflow manually from the repository's **Actions** tab to start the first batch. GitHub Actions must be allowed to write repository contents; the workflow uses its built-in token.

To keep each run bounded, PDFs larger than 25 MB or longer than 200 pages are skipped, and unreadable files are logged without being cached so they can be retried after correction.

**Transparency:** the repository is public, so `.ai-cache/` text is public too. For AI answers, the student's question and selected text excerpts are sent to whichever configured third-party provider responds. Review each provider's terms and retention policy before adding its key. Free quotas and availability are not guaranteed. The current best-effort cooldown is in-memory only; it is not a durable quota or strong abuse prevention.

The answer endpoint supports up to ten providers using HTTPS OpenAI-compatible Chat Completions endpoints. Configure only providers whose terms permit this use. Add one set of Vercel environment variables per provider; keys must never be placed in HTML or Git:

```text
AI_PROVIDER_1_URL=https://provider.example/v1/chat/completions
AI_PROVIDER_1_API_KEY=replace_with_provider_key
AI_PROVIDER_1_MODEL=replace_with_model_id
AI_PROVIDER_1_NAME=Provider 1

AI_PROVIDER_2_URL=https://another-provider.example/v1/chat/completions
AI_PROVIDER_2_API_KEY=replace_with_provider_key
AI_PROVIDER_2_MODEL=replace_with_model_id
AI_PROVIDER_2_NAME=Provider 2
```

Repeat the same four variables with slot numbers `3` through `10` as needed. `NAME` is optional; the URL, API key, and model are required together. Each URL must point directly to that provider's HTTPS `/chat/completions` endpoint. The router rotates its starting provider between warm requests and tries at most two providers per question by default; it may try another configured provider if a request fails. One provider normally handles a successful request.

Optional Vercel settings (defaults shown):

```text
AI_MAX_PROVIDER_ATTEMPTS=2
AI_PROVIDER_TIMEOUT_MS=10000
AI_MAX_COMPLETION_TOKENS=700
AI_SOLVE_MAX_COMPLETION_TOKENS=2200
AI_CONTEXT_CHAR_LIMIT=12000
AI_COOLDOWN_SECONDS=20
```

Attempt count must be 1-2, timeout 1000-10000 ms, single-answer completion tokens 100-1500, solution completion tokens 500-4000, context 1000-18000 characters, and cooldown 1-3600 seconds. The AI function allows up to 30 seconds so it can wait for up to two provider attempts. A timeout or provider failure can consume that provider's quota even when another provider eventually answers. The cooldown is only a best-effort speed bump because Vercel may run requests in separate instances. The helper currently accepts site-hosted PDFs; local uploads and standalone images are not indexed.

## WhatsApp past-questions bot

The Phase 1 bot runs as a separate Cloudflare Worker with D1. It reads the existing public University of Ghana library in `SCodeGit/trial/University of Ghana(UG)` and sends PDF links from that repository; it does not move or change the current website's files. The Worker builds its paper index from GitHub's repository tree and reads copyable text only from the repository's existing `.ai-cache/<git-blob-sha>.json` files. It never runs live OCR. A Super Admin can mark papers that contain diagrams in the bot admin page.

WhatsApp browsing follows the website's question type → level → semester → programme flow. A programme must be selected before results are shown; programme lists are paginated when needed.

Open **WhatsApp bot controls and student messages** from the administrator section of `cms.html`. The page uses the existing CMS administrator session; contributors continue to see their normal upload page and are rejected by the bot admin API. The Vercel CMS API proxies administrator requests to the Worker using a server-only shared secret.

The admin page controls the bot lock, optional pass lock, checkout, semester and full-level prices, timezone, student-facing messages, optional semester calendar, promo codes, manual user passes, and diagram flags. Turn off **Require a pass to download PDFs** to allow free WhatsApp downloads; search remains free either way. Set both prices independently (for example, GH₵5 per semester and GH₵8 for a full level). A successfully purchased semester pass covers its selected level and semester for four months from payment; a full-level pass covers that level's semesters for one year from payment. Checkout does not depend on calendar dates. Its Premium analytics area reports current premium users and passes, distinct paying users, verified successful payment totals, and recent active members. Revenue figures exclude free promo passes and manual grants; Paystack Dashboard remains authoritative for settlements, refunds, and reconciliation. The calendar remains available for administration and scheduled renewal messages. Phase 1 AI solving is hard-disabled.

At checkout, students can redeem a promo code before paying, use the hosted Paystack checkout link, or choose a direct Ghana Mobile Money charge. Direct Mobile Money collects an email if needed, asks whether to use the WhatsApp number or another Ghana number, then prompts for MTN, Telecel, or AirtelTigo. Paystack's `charge.success` webhook is verified before the pass is activated; the hosted checkout link remains available as a fallback.

### Local development

Install the project's existing Node dependencies, then use two PowerShell windows:

```powershell
# Worker window: apply the local D1 schema, then start the Worker.
Set-Location cloudflare\whatsapp-bot
npm.cmd install
npm.cmd run db:migrate:local
npm.cmd run dev
```

Create `cloudflare\whatsapp-bot\.dev.vars` for local-only Worker values:

```text
BOT_ADMIN_API_SECRET=use-the-same-random-secret-of-at-least-16-characters
```

In the second PowerShell window, configure the existing CMS session and the matching local bridge secret, then run the local site/API server:

```powershell
$env:PORT = "3000"
$env:CMS_SITE_ORIGIN = "http://127.0.0.1:3000"
$env:CMS_ADMIN_PASSWORD = "choose-a-local-admin-password"
$env:CMS_SESSION_SECRET = "use-a-random-value-of-at-least-32-characters"
$env:CMS_INVITE_PEPPER = "use-a-different-random-value-of-at-least-32-characters"
$env:BOT_WORKER_ADMIN_URL = "http://127.0.0.1:8787/admin"
$env:BOT_ADMIN_API_SECRET = "use-the-same-random-value-as-.dev.vars"
node dev-server.cjs
```

Open `http://127.0.0.1:3000/cms`, sign in as the administrator, and open the bot controls. The CMS page handles contributor uploads, admin invites, and submission review; WhatsApp bot settings and premium analytics open from its admin section. The local bot will not send WhatsApp messages or initiate Paystack payments until provider credentials and a public HTTPS callback are configured. Never commit `.dev.vars` or production secrets.

### Production setup

1. Create the Cloudflare D1 database, replace the local placeholder `database_id` in `cloudflare\whatsapp-bot\wrangler.toml`, and apply the migration remotely:

   ```powershell
   Set-Location cloudflare\whatsapp-bot
   npm.cmd run db:create
   npm.cmd run db:migrate:remote
   ```

2. Configure Worker secrets with `npx wrangler secret put`: `BOT_ADMIN_API_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `META_APP_SECRET`, `PAYSTACK_SECRET_KEY`, `PAYMENT_CALLBACK_URL`, `WHATSAPP_RENEWAL_TEMPLATE_NAME`, and `WHATSAPP_RENEWAL_TEMPLATE_LANGUAGE`. Set the currently supported `WHATSAPP_API_VERSION` and `WHATSAPP_PHONE_NUMBER_ID` in Worker variables/secrets. `BOT_ADMIN_API_SECRET` is a separate, randomly generated bridge secret of at least 16 characters; configure the exact same value in the CMS hosting environment. Keep API versions current; do not copy credentials into this repository.
3. Deploy the Worker with `npm.cmd run deploy`. Set `PAYMENT_CALLBACK_URL` to the Worker HTTPS origin plus `/payment/callback`.
4. Configure Vercel `BOT_WORKER_ADMIN_URL` as the Worker HTTPS URL plus `/admin`, and set `BOT_ADMIN_API_SECRET` to the same random secret (at least 16 characters) used by the Worker.
5. Configure Meta's webhook URL as `<Worker HTTPS URL>/webhooks/whatsapp`, using the Worker verification token. Configure Paystack's webhook URL as `<Worker HTTPS URL>/api/paystack/webhook`.
6. Create and obtain approval for a WhatsApp message template for semester renewal. The scheduled Worker sends only that approved template, once per student per semester; it does not send free-form messages outside WhatsApp's service window.
7. Sign in to the existing CMS administrator portal, sync the question library, set the semester and full-level prices, create any promo codes, edit and publish all student messages, and enable checkout. Semester calendar entries are not required to sell passes.

The Worker uses the GitHub library as the file host, so it does not require R2 for Phase 1. Paystack is not enabled by a browser callback alone: the Worker verifies the reference, success status, exact pesewa amount, GHS currency, payer email when provided, and signed webhook using the Paystack secret. The admin portal reports application records; Paystack Dashboard remains authoritative for settlements, refunds, and disputes.
