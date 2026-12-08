# SCode Past Questions

This folder contains the supplied Colleges of Education past-questions website and its invite-only upload CMS. Public questions and invite records are stored in the `SCodeGit/trial` GitHub repository. The CMS uses a Vercel serverless API to keep the GitHub write token out of contributors' browsers.

## Configure Vercel

The Vercel project must deploy this repository from its root so that `/api/cms.js` and `/api/ai.js` are available. Add these environment variables to the Vercel project, then redeploy:

- `GITHUB_TOKEN`: a fine-grained GitHub token restricted to `SCodeGit/trial`, with **Contents: Read and write** permission. This token is only used by the server-side Vercel function. Never put it in website code or give it to contributors.
- `CMS_ADMIN_PASSWORD`: a strong, private password only the site administrator uses to sign in and issue invite codes.
- `CMS_SESSION_SECRET`: a private random value of at least 32 characters used to sign secure session cookies.
- `CMS_INVITE_PEPPER`: a different private random value of at least 32 characters used to protect invite-code hashes and encrypt contributor names stored in the repository. Keep it unchanged while contributor records are retained.
- `CMS_SITE_ORIGIN`: `https://trial-two-peach.vercel.app` (update if the production site domain changes).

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

1. Open `https://trial-two-peach.vercel.app/cms.html`.
2. The administrator signs in with `CMS_ADMIN_PASSWORD`, confirms a contributor, and creates a one-time invite code.
3. Send that code privately to the contributor. It expires after 48 hours and can be redeemed once.
4. The contributor opens the CMS on a phone, enters their name and invite code, chooses University → Question type (Exam or Quiz) → Level → Semester → Program, and uploads PDFs or photos. Exam files remain in the existing Program folder; Quiz files are stored in that Program's `Quiz` subfolder. Names are self-reported and encrypted in the public repository.
5. Uploads are committed directly to the selected GitHub folder and published immediately. Existing filenames are not overwritten.

Admins can revoke or remove named contributor sessions from the CMS. **Clear all contributor access** signs out everyone, including older unnamed sessions, and cancels unused invite codes. Contributors can rename files uploaded with a tracked session; older files can be renamed by an admin. Admins can rename any file or delete one from the current site. Deleting a file from the current branch does not erase it from prior GitHub history.

Invite-code hashes and encrypted contributor names are stored in `.cms-invites.json` in the public repository. File ownership identifiers are stored in `.cms-file-owners.json`; they contain random session identifiers, not contributor names. Contributor sessions use secure, HTTP-only cookies. The GitHub token is never returned to the browser. The CMS supports PDF, JPEG, PNG, and WebP files up to 10 MB each by encrypting temporary upload chunks before storing them as GitHub blobs, then committing the completed file to the selected folder.

Contributors can take/select page photos in the CMS and choose either one compressed PDF or separate numbered JPEG images. For either option, photos are resized and compressed on the contributor's device. In image mode, filenames use the entered title and page numbers in selection order; images are displayed alongside PDFs on the public page. The finished files use the same authenticated upload and 10 MB per-file limit. Photos are not sent to an image-conversion service.

The public page reads folders and supported files directly from the same GitHub repository, displays images inline, and has an Exam/Quiz selector. GitHub Pages or Vercel may take a short time to display newly committed files.

## AI study helper

The public page has a question form for site-hosted PDFs. It uses cached PDF text, selects relevant pages, and sends the question plus those excerpts to a configured AI provider. The original PDF is not sent to the answer provider. Answers can be wrong; students should check the source PDF.

The GitHub Actions workflow `Build the searchable past-question archive` runs on PDF changes, daily, or manually. Each run processes at most 15 PDFs; background AI solving is capped at 15 calls per run and 30 calls per UTC day across chained runs. It extracts selectable text first and runs English Tesseract OCR locally on the GitHub runner for pages with little extracted text. OCR needs no API key. Text caches are stored under `.ai-cache/` by PDF blob SHA; answer keys are stored under `ai-answers/`, with a searchable catalog at `ai-index/master-index.json`. Partial solver progress, daily usage, and failures are tracked under `.ai-index/`. Failed items back off for 23 hours and can be retried manually from **Actions** with the retry-failures option enabled. GitHub Actions needs permission to write repository contents, issues, and workflow dispatches; the workflow uses its built-in token.

PDFs larger than 25 MB or longer than 200 pages are skipped. Unreadable PDFs are logged but not cached, so a later run can retry them.

**Transparency:** the repository is public, so `.ai-cache/` text and published answer keys are public too. For live AI answers, the student's question and selected text excerpts are sent to whichever configured third-party provider responds. Review providers' terms and retention policy before adding keys. Free quotas and availability are not guaranteed. The background archive pipeline has a durable 30-request daily cap; the live endpoint's best-effort cooldown is in-memory only and is not a durable quota or strong abuse prevention.

The answer endpoint supports up to ten providers using HTTPS OpenAI-compatible Chat Completions endpoints. Add one set of Vercel environment variables per provider; keys must never be placed in HTML or Git:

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

Repeat with slot numbers `3` through `10` as needed. `NAME` is optional; URL, API key, and model are required together. Each URL must be a provider's HTTPS `/chat/completions` endpoint. The router rotates its starting provider between warm requests and tries at most two providers per question by default; a failed provider may still consume quota.

Optional Vercel values (defaults shown):

```text
AI_MAX_PROVIDER_ATTEMPTS=2
AI_PROVIDER_TIMEOUT_MS=3000
AI_MAX_COMPLETION_TOKENS=700
AI_CONTEXT_CHAR_LIMIT=12000
AI_COOLDOWN_SECONDS=20
```

Allowed ranges: attempts 1-2, timeout 1000-3000 ms, completion tokens 100-1500, context 1000-18000 characters, and cooldown 1-3600 seconds. The cooldown is only a best-effort speed bump because Vercel may run requests in separate instances. The helper accepts site-hosted PDFs; local uploads and standalone images are not indexed.
