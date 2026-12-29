"use strict";

const { PDFDocument, PDFName, PDFString, StandardFonts, degrees, rgb } = require("pdf-lib");

const WATERMARK_MARKER = "scode-past-questions-watermark-v1";

async function watermarkPdf(content, origin, options = {}) {
  let pdf;
  try {
    pdf = await PDFDocument.load(content);
  } catch {
    const error = new Error("This PDF is invalid or encrypted and could not be watermarked.");
    error.status = 422;
    throw error;
  }

  const keywords = pdf.getKeywords() || [];
  if (options.skipIfWatermarked && keywords.includes(WATERMARK_MARKER)) {
    return { content: Buffer.from(content), changed: false };
  }

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const label = `SCode Past Questions - ${origin}`;
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    const footerSize = Math.max(6, Math.min(9, width / (label.length * 0.55)));
    const footerWidth = font.widthOfTextAtSize(label, footerSize);
    const markSize = Math.min(24, Math.max(10, width / (label.length * 0.65)));
    const markWidth = font.widthOfTextAtSize(label, markSize);
    const footerX = Math.max(8, (width - footerWidth) / 2);
    const footerY = 10;
    page.drawText(label, {
      x: footerX,
      y: footerY,
      size: footerSize,
      font,
      color: rgb(0.2, 0.2, 0.2),
      opacity: 0.65
    });
    page.node.addAnnot(pdf.context.obj({
      Type: PDFName.of("Annot"),
      Subtype: PDFName.of("Link"),
      Rect: [footerX, footerY - 2, footerX + footerWidth, footerY + footerSize + 2],
      Border: [0, 0, 0],
      A: {
        Type: PDFName.of("Action"),
        S: PDFName.of("URI"),
        URI: PDFString.of(`${origin}/`)
      }
    }));
    page.drawText(label, {
      x: (width - markWidth) / 2,
      y: height / 2,
      size: markSize,
      font,
      color: rgb(0.25, 0.25, 0.25),
      opacity: 0.12,
      rotate: degrees(-35)
    });
  }

  pdf.setKeywords([...keywords, WATERMARK_MARKER]);
  pdf.setSubject(`Watermarked for ${origin} by SCode Past Questions`);
  const watermarked = Buffer.from(await pdf.save());
  return { content: watermarked, changed: true };
}

module.exports = { WATERMARK_MARKER, watermarkPdf };
