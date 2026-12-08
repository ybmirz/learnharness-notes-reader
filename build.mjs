// Builds dist/ from src/ and vendor/ using Node built-ins only. Preserves data/.
// pdf.js .mjs files are renamed to .js: the host serves only known extensions
// with a JavaScript MIME type, and module imports need one.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
if (existsSync(dist) && lstatSync(dist).isSymbolicLink()) throw new Error("Refusing to build into a symlinked dist/");
if (existsSync(join(dist, "data"))) throw new Error("Refusing to build: misplaced dist/data/");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "assets", "pdfjs"), { recursive: true });

for (const f of ["main.js", "backend.cjs", "styles.css"]) copyFileSync(join(root, "src", f), join(dist, f));
const vendor = join(root, "vendor", "pdfjs");
for (const f of readdirSync(vendor)) {
	const from = join(vendor, f);
	if (f.endsWith(".mjs")) copyFileSync(from, join(dist, "assets", "pdfjs", f.replace(/\.mjs$/, ".js")));
	else if (f === "LICENSE") copyFileSync(from, join(dist, "assets", "pdfjs", "LICENSE.txt"));
	else cpSync(from, join(dist, "assets", "pdfjs", f), { recursive: true });
}
writeFileSync(join(dist, "manifest.json"), JSON.stringify({
	apiVersion: 1,
	id: "notes-reader",
	name: "Notes Reader",
	version: "0.1.0",
	minAppVersion: "0.8.0",
	description: "Browse and read your notes folder (PDF, Markdown, text, images) in a panel docked beside the session.",
	author: "local",
	main: "main.js",
	backend: "backend.cjs",
	styles: "styles.css",
}, null, "\t") + "\n");
console.log("Built", dist);
