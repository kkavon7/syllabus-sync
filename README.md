# Syllabus Sync

Paste your syllabi, check the dates it found, and download one calendar file (.ics) for Google Calendar, Apple Calendar or Outlook. It also shows crunch weeks, back-loaded classes, grade weights, exam countdowns, study guides, and what you need on the final.

BMIS 235 final project by Kyle Kavon.

## Privacy
Everything runs in the browser. Nothing is uploaded. Saved work stays in the browser's own storage. The repo has no keys, passwords or personal data, and the sample syllabi are made up.

## Files
- `index.html`: the home page: problem, tool, and "Did it work?"
- `presentation.html`: the two-minute presentation deck
- `css/styles.css`: styles, with light/dark mode and phone layout
- `js/parser.js`: rules-based syllabus reader (dates, keywords, grade weights, meeting times, policies). Anything it guesses gets flagged.
- `js/files.js`: reads PDF, Word (.docx) and text files in the browser. PDFs use the pdf.js library, loaded from cdnjs when needed; the file itself is never uploaded
- `js/ics.js`: calendar file writer
- `js/app.js`: page logic (review table, analytics, study guides, grade calculator, check-in, share link, free-time compare)
- `js/samples.js`: three fake sample syllabi with different layouts
- `tests/parse-samples.js`: `node tests/parse-samples.js` prints what the parser finds in each sample

## Run locally
```
python3 -m http.server 8765
```
Then open http://localhost:8765

## Deploy (GitHub Pages)
Push to a public repo, then go to Settings → Pages → Deploy from a branch → `main`, `/ (root)`.
