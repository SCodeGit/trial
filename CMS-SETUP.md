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
4. The contributor opens the CMS on a phone, enters their name and invite code, chooses University → Level → Semester → Program, and uploads a PDF. Names are self-reported and encrypted in the public repository.
5. Uploads are committed directly to the selected GitHub folder and published immediately. Existing filenames are not overwritten.

Admins can revoke or remove named contributor sessions from the CMS. **Clear all contributor access** signs out everyone, including older unnamed sessions, and cancels unused invite codes. Contributors can rename PDFs uploaded with a tracked session; older files can be renamed by an admin. Admins can rename any PDF or delete one from the current site. Deleting a PDF from the current branch does not erase it from prior GitHub history.

Invite-code hashes and encrypted contributor names are stored in `.cms-invites.json` in the public repository. PDF ownership identifiers are stored in `.cms-file-owners.json`; they contain random session identifiers, not contributor names. Contributor sessions use secure, HTTP-only cookies. The GitHub token is never returned to the browser. The CMS supports PDF files up to 10 MB by encrypting temporary upload chunks before storing them as GitHub blobs, then committing the completed PDF to the selected folder.

The public page reads folders and PDFs directly from the same GitHub repository. GitHub Pages or Vercel may take a short time to display newly committed files.
