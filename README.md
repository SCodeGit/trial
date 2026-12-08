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
