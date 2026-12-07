# SCode Past Questions

This folder contains the supplied Colleges of Education past-questions website and its invite-only upload CMS. Public questions and invite records are stored in the `SCodeGit/trial` GitHub repository. The CMS uses a Vercel serverless API to keep the GitHub write token out of contributors' browsers.

## Configure Vercel

The Vercel project must deploy this repository from its root so that `/api/cms.js` is available. Add these environment variables to the Vercel project, then redeploy:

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

## Adding AI later

For scanned/image-only PDFs, extract text first with OCR and pass the extracted text—not the original multi-megabyte scan—to an AI model. Tesseract.js can run OCR in a browser without a paid API, although long documents can be slow on phones; server-side Tesseract is another no-per-page-cost option. Google AI Studio's Gemini API may offer a free usage tier, subject to current quotas, eligibility, and terms. Local models through Ollama avoid per-request fees but require a capable computer/server. Free hosted quotas can change, so check the provider's current terms before relying on them.

For this site, a sensible next step is a server-side OCR/AI endpoint with strict size/rate limits and no model key in browser code. OCR can run only for scanned PDFs, while text-based PDFs can be parsed directly. Keep OCR text and generated answers separate from the published source PDF, and disclose any third-party processing to contributors.
