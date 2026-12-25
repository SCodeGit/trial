# PDF watermark workflow

The GitHub Actions workflow **Watermark past-question PDFs** adds a centered,
faint watermark and a small footer to eligible PDFs in the question library.
It works on one batch at a time and updates PDFs in place; it does not create
separate copies.

## Start a batch manually

1. Open the repository's **Actions** tab.
2. Select **Watermark past-question PDFs**.
3. Select **Run workflow**, choose `main`, set the batch size (1-100), and run.
4. Repeat until the run reports that it examined 0 PDFs. Each run commits its
   changes to `main`.

PDFs committed to `main` also trigger the workflow automatically. Uploads that
are still in `public-submissions/` are excluded; approved PDFs are processed
after they are moved into the question library.

The workflow uses a partial, sparse checkout and fetches only the PDF blobs it
processes, not the entire PDF collection. PDFs larger than 25 MB and PDFs that
cannot be parsed are reported in the run log and left unchanged.

The watermark domain defaults to `https://scode-pq.thevaltiss.com`. For another
domain, create the repository Actions variable `WATERMARK_SITE_ORIGIN` with its
HTTPS origin. The watermark manifest prevents repeat processing. Changing the
domain does not rewrite files that the workflow has already marked.
