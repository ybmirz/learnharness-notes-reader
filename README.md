# Notes Reader (local LearnHarness plugin)

A panel docked on the right of LearnHarness for reading your notes folder beside a session:
PDF (pdf.js, selectable text, zoom), Markdown (host renderer with math), .tex/.txt and other
text, HTML (sandboxed, scripts off) and images. Read-only: it never changes your files.

- Toggle: the book button in the sidebar, the session top bar or the graph view, or Ctrl+Shift+E.
- Files / Back switches between the file list (with name search) and the open file.
- The copy button copies the file's full path; paste it into a session so the teacher can read it.
- Drag the panel's left edge to resize it (or focus it and use the arrow keys).
- Notes folder: Settings > Community plugins > Notes Reader. The default is
  ~/Downloads/Masters Notes/LearnHarness Library.

Docking is a local workaround: API v1 has no docked surface yet (upstream issue #1138), so the
panel pads the app's main layout row. A LearnHarness update that changes that layout could
make the panel overlap instead of dock.

Rebuild after editing src/: `node build.mjs` (Node built-ins only; data/ is preserved), then
restart LearnHarness. pdf.js 6.3.289 (Apache-2.0) is vendored in vendor/pdfjs.

## License

MIT, see [LICENSE](LICENSE).

Third-party: bundles [PDF.js](https://github.com/mozilla/pdf.js) in `vendor/pdfjs/`, licensed under Apache-2.0 (see `vendor/pdfjs/LICENSE`).
