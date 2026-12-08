"use strict";
// Notes Reader backend: lists and reads files under ONE learner-chosen root folder.
// Read-only. Every path is resolved and checked to stay inside the root (symlinks too).
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const DEFAULT_ROOT = path.join(require("node:os").homedir(), "Downloads", "Masters Notes", "LearnHarness Library");
const MAX_READ_BYTES = 40 * 1024 * 1024;
const MAX_FIND_ENTRIES = 20000;
const TEXT_EXT = new Set([".md", ".markdown", ".txt", ".tex", ".rst", ".org", ".adoc", ".csv", ".json", ".py", ".m", ".bib", ".log"]);
const IMAGE_MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

function kindOf(name) {
	const ext = path.extname(name).toLowerCase();
	if (ext === ".pdf") return "pdf";
	if (ext === ".md" || ext === ".markdown") return "markdown";
	if (ext === ".html" || ext === ".htm") return "html";
	if (TEXT_EXT.has(ext)) return "text";
	if (IMAGE_MIME[ext]) return "image";
	return "other";
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

exports.activate = function activate(ctx) {
	const configFile = path.join(ctx.dataDirectory, "config.json");

	function loadConfig() {
		try {
			const raw = JSON.parse(fs.readFileSync(configFile, "utf8"));
			if (raw && raw.version === 1 && typeof raw.root === "string" && raw.root) return raw;
		} catch { /* missing or unreadable: defaults */ }
		return { version: 1, root: DEFAULT_ROOT };
	}
	async function saveConfig(config) {
		await fsp.mkdir(ctx.dataDirectory, { recursive: true });
		const tmp = configFile + ".tmp-" + process.pid;
		await fsp.writeFile(tmp, JSON.stringify(config, null, "\t"));
		await fsp.rename(tmp, configFile);
	}

	async function realRoot() {
		const { root } = loadConfig();
		let real;
		try { real = await fsp.realpath(root); } catch { throw new Error(`Notes folder not found: ${root}. Change it in the plugin's settings.`); }
		if (!(await fsp.stat(real)).isDirectory()) throw new Error(`Notes folder is not a directory: ${root}`);
		return real;
	}
	// Resolve a root-relative path and refuse anything that escapes the root.
	async function resolveInside(rel) {
		if (rel !== undefined && typeof rel !== "string") throw new Error("Invalid path");
		const root = await realRoot();
		const target = path.resolve(root, rel || ".");
		let real;
		try { real = await fsp.realpath(target); } catch { throw new Error("File not found: " + (rel || ".")); }
		if (real !== root && !real.startsWith(root + path.sep)) throw new Error("Path is outside the notes folder");
		return { root, real };
	}
	const relOf = (root, abs) => path.relative(root, abs).split(path.sep).join("/");

	ctx.handle("config.get", () => loadConfig());

	ctx.handle("config.set", async (input) => {
		const root = input && typeof input.root === "string" ? input.root.trim() : "";
		if (!root || !path.isAbsolute(root)) throw new Error("Enter an absolute folder path.");
		let stat;
		try { stat = await fsp.stat(root); } catch { throw new Error("That folder does not exist."); }
		if (!stat.isDirectory()) throw new Error("That path is not a folder.");
		const config = { version: 1, root };
		await saveConfig(config);
		return config;
	});

	ctx.handle("list", async (input) => {
		const { root, real } = await resolveInside(input && input.rel);
		const dirents = await fsp.readdir(real, { withFileTypes: true });
		const entries = [];
		for (const d of dirents) {
			if (d.name.startsWith(".")) continue;
			const abs = path.join(real, d.name);
			let isDir = d.isDirectory();
			if (d.isSymbolicLink()) { try { isDir = (await fsp.stat(abs)).isDirectory(); } catch { continue; } }
			entries.push({ name: d.name, rel: relOf(root, abs), type: isDir ? "dir" : "file", kind: isDir ? "dir" : kindOf(d.name) });
		}
		entries.sort((a, b) => (a.type === b.type ? collator.compare(a.name, b.name) : a.type === "dir" ? -1 : 1));
		return { root, rel: relOf(root, real), entries };
	});

	ctx.handle("find", async (input) => {
		const query = input && typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
		if (!query) return { results: [] };
		const root = await realRoot();
		const results = [];
		const stack = [root];
		let seen = 0;
		while (stack.length && results.length < 200 && seen < MAX_FIND_ENTRIES) {
			const dir = stack.pop();
			let dirents;
			try { dirents = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
			for (const d of dirents) {
				if (d.name.startsWith(".")) continue;
				seen++;
				const abs = path.join(dir, d.name);
				if (d.isDirectory()) stack.push(abs);
				else if (d.isFile() && d.name.toLowerCase().includes(query)) {
					results.push({ name: d.name, rel: relOf(root, abs), type: "file", kind: kindOf(d.name) });
				}
			}
		}
		results.sort((a, b) => collator.compare(a.rel, b.rel));
		return { results };
	});

	ctx.handle("read", async (input) => {
		const { real } = await resolveInside(input && input.rel);
		const stat = await fsp.stat(real);
		if (!stat.isFile()) throw new Error("Not a file");
		if (stat.size > MAX_READ_BYTES) throw new Error(`File is too large to preview (${Math.round(stat.size / 1048576)} MiB, limit 40 MiB).`);
		const kind = kindOf(real);
		const bytes = await fsp.readFile(real);
		if (kind === "markdown" || kind === "text" || kind === "html") return { kind, text: bytes.toString("utf8"), size: stat.size, mtimeMs: stat.mtimeMs };
		if (kind === "pdf" || kind === "image") {
			return { kind, mime: kind === "pdf" ? "application/pdf" : IMAGE_MIME[path.extname(real).toLowerCase()], base64: bytes.toString("base64"), size: stat.size, mtimeMs: stat.mtimeMs };
		}
		return { kind: "other", size: stat.size, mtimeMs: stat.mtimeMs };
	});
};
