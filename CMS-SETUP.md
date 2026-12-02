# SCode Past Questions

This folder contains the supplied Colleges of Education past-questions website and its invite-only upload CMS. Public questions and invite records are stored in the `SCodeGit/trial` GitHub repository. The CMS uses a Vercel serverless API to keep the GitHub write token out of contributors' browsers.

## Configure Vercel

The Vercel project must deploy this repository from its root so that `/api/cms.js` is available. Add these environment variables to the Vercel project, then redeploy:

- `GITHUB_TOKEN`: a fine-grained GitHub token restricted to `SCodeGit/trial`, with **Contents: Read and write** permission. This token is only used by the server-side Vercel function. Never put it in website code or give it to contributors.
- `CMS_ADMIN_PASSWORD`: a strong, private password only the site administrator uses to sign in and issue invite codes.
- `CMS_SESSION_SECRET`: a private random value of at least 32 characters used to sign secure session cookies.
- `CMS_INVITE_PEPPER`: a different private random value of at least 32 characters used to protect invite-code hashes stored in the repository.
- `CMS_SITE_ORIGIN`: `https://trial-two-peach.vercel.app` (update if the production site domain changes).

Generate random values locally with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Generate separate values for `CMS_SESSION_SECRET` and `CMS_INVITE_PEPPER`. Store all secrets in Vercel Environment Variables, not in this folder, GitHub, or chat. If a GitHub token has been shared, revoke it and create a new one before adding it to Vercel.

Optional repository settings default to the current site; override only if needed:

- `CMS_GITHUB_OWNER` (default `SCodeGit`)
- `CMS_GITHUB_REPOSITORY` (default `trial`)
- `CMS_GITHUB_BRANCH` (default `main`)

## Use the CMS

1. Open `https://trial-two-peach.vercel.app/cms.html`.
2. The administrator signs in with `CMS_ADMIN_PASSWORD`, confirms a contributor, and creates a one-time invite code.
3. Send that code privately to the contributor. It expires after 48 hours and can be redeemed once.
4. The contributor opens the CMS on a phone, redeems the code, chooses University → Level → Semester → Program, and uploads a PDF.
5. Uploads are committed directly to the selected GitHub folder and published immediately. Existing filenames are not overwritten.

Invite-code hashes (not the codes) are stored in `.cms-invites.json` in the public repository. Contributor sessions use secure, HTTP-only cookies. The GitHub token is never returned to the browser. The Vercel API accepts PDF files up to 3 MB because of the serverless request-size limit.

The public page reads folders and PDFs directly from the same GitHub repository. GitHub Pages or Vercel may take a short time to display newly committed files.
