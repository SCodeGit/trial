# PDF watermark workflow

The GitHub Actions workflow **Watermark past-question PDFs** adds a centered,
faint watermark and a small footer to eligible PDFs in the question library.
The centered watermark is plain text; only the small footer strip at the bottom
of each page links to the site. It updates PDFs in place; it does not create
separate copies.

## Process the library

1. Open the repository's **Actions** tab.
2. Select **Watermark past-question PDFs**.
3. Select **Run workflow**, choose `main`, and start `process_all`.

The workflow processes the pending queue in batches of up to 100 PDFs, waits
10 seconds between batches, and commits each batch to `main`. PDFs added to
`main` also start queue processing automatically. Uploads that are still in
`public-submissions/` are excluded; approved PDFs are processed after they are
moved into the question library.

Failed or oversized PDFs are recorded in `.watermark-failures.json` and do not
block later files. To retry them, run the workflow again with mode
`retry_failed`. Each failed file is attempted at most once per workflow run.

The workflow uses a partial, sparse checkout and fetches only the PDF blobs it
processes, not the entire PDF collection. PDFs larger than 25 MB and PDFs that
cannot be parsed are reported in the run log and left unchanged.

The watermark domain defaults to `https://scode-pq.thevaltiss.com`. For another
domain, create the repository Actions variable `WATERMARK_SITE_ORIGIN` with its
HTTPS origin. The watermark manifest prevents repeat processing. Changing the
domain does not rewrite files that the workflow has already marked.
