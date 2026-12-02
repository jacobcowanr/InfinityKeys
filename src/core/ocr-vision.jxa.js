// macOS OCR via Apple's Vision framework (JXA), fully offline. Usage:
//   osascript -l JavaScript ocr-vision.jxa.js image <image-path>
//   osascript -l JavaScript ocr-vision.jxa.js pdf   <pdf-path> [maxPages]
// Prints JSON: [{ page, text, x, y, h }] (normalized coords, origin bottom-left).
// Language correction is OFF so API keys are not "autocorrected" into words.
ObjC.import('Foundation');
ObjC.import('AppKit');
ObjC.import('Vision');
ObjC.import('Quartz');   // PDFKit

function recognize(handler, page, out) {
  const req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = 0;            // VNRequestTextRecognitionLevelAccurate
  req.usesLanguageCorrection = false;
  // Pin Latin script: without this, some macOS versions (seen on macOS 26)
  // read look-alike glyphs as Cyrillic, e.g. "Px4" -> "Рх4".
  req.recognitionLanguages = $(['en-US']);
  if (req.respondsToSelector('setAutomaticallyDetectsLanguage:')) req.automaticallyDetectsLanguage = false;
  const err = Ref();
  if (!handler.performRequestsError($([req]), err)) return;
  const obs = req.results;
  for (let i = 0; i < obs.count; i++) {
    const o = obs.objectAtIndex(i);
    const cand = o.topCandidates(1);
    if (!cand.count) continue;
    const bb = o.boundingBox;
    out.push({ page, text: cand.objectAtIndex(0).string.js, x: bb.origin.x, y: bb.origin.y, h: bb.size.height });
  }
}

function run(argv) {
  const [mode, file, maxPagesArg] = argv;
  const url = $.NSURL.fileURLWithPath(file);
  const out = [];
  if (mode === 'pdf') {
    const doc = $.PDFDocument.alloc.initWithURL(url);
    if (!doc || doc.isNil()) return JSON.stringify({ error: 'Could not open PDF' });
    const pages = Math.min(doc.pageCount, Number(maxPagesArg) || 20);
    for (let p = 0; p < pages; p++) {
      const page = doc.pageAtIndex(p);
      const box = page.boundsForBox(0);                 // kPDFDisplayBoxMediaBox
      const scale = Math.min(3, 2400 / Math.max(box.size.width, box.size.height, 1));
      const img = page.thumbnailOfSizeForBox($.NSMakeSize(box.size.width * scale, box.size.height * scale), 0);
      const data = img.TIFFRepresentation;
      recognize($.VNImageRequestHandler.alloc.initWithDataOptions(data, $({})), p + 1, out);
    }
  } else {
    recognize($.VNImageRequestHandler.alloc.initWithURLOptions(url, $({})), 1, out);
  }
  return JSON.stringify(out);
}
