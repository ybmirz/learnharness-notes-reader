// Notes Reader: a right-hand docked panel for browsing and reading the learner's
// notes folder (PDF, Markdown, text, images) beside the session.
//
// LearnHarness API v1 has no docked-surface API yet (issue #1138), so this plugin
// owns a fixed panel on document.body and pads the app's main flex row so the
// session column shrinks instead of being covered. Plugins are trusted local code
// running in the app page; this is a local workaround, not a host contract.

const STORE_KEY = "notes-reader:v1";
const MIN_WIDTH = 320;
const DEFAULT_WIDTH = 520;
const ICON_BOOK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>';
const KIND_ICON = { dir: "📁", pdf: "📕", html: "🌐", markdown: "📝", text: "📄", image: "🖼️", other: "📎" };

function loadStore() {
	try { return { ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") }; } catch { return {}; }
}
function saveStore(state) {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify({
			open: state.open, width: state.width, showFiles: state.showFiles,
			current: state.current, expanded: [...state.expanded], zoom: state.zoom,
		}));
	} catch { /* storage unavailable: session-only state */ }
}
function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === undefined || v === null || v === false) continue;
		if (k === "class") node.className = v;
		else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? "" : String(v));
	}
	for (const c of children) if (c !== null && c !== undefined) node.append(c);
	return node;
}
function base64ToBytes(b64) {
	const bin = atob(b64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return bytes;
}

export function activate(ctx) {
	const stored = loadStore();
	const state = {
		open: !!stored.open,
		width: Number.isFinite(stored.width) ? stored.width : DEFAULT_WIDTH,
		showFiles: stored.showFiles !== false || !stored.current,
		current: stored.current && typeof stored.current.rel === "string" ? stored.current : null,
		expanded: new Set(Array.isArray(stored.expanded) ? stored.expanded : []),
		zoom: typeof stored.zoom === "number" || stored.zoom === "fit" ? stored.zoom : "fit",
		root: "",
	};
	const assetUrl = (p) => new URL(p, import.meta.url).href;
	let pdfjsPromise = null;
	const loadPdfjs = () => (pdfjsPromise ??= import(assetUrl("assets/pdfjs/pdf.min.js")).then((lib) => {
		lib.GlobalWorkerOptions.workerSrc = assetUrl("assets/pdfjs/pdf.worker.min.js");
		return lib;
	}));

	// ---------- panel DOM ----------
	const resize = el("div", { class: "nr-resize", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize notes panel", tabindex: "0" });
	const filesBtn = el("button", { class: "nr-btn", type: "button", title: "Show files" }, "☰ Files");
	const title = el("div", { class: "nr-title" });
	const pageInfo = el("span", { class: "nr-pageinfo" });
	const zoomOut = el("button", { class: "nr-btn", type: "button", title: "Zoom out" }, "−");
	const zoomLabel = el("button", { class: "nr-btn nr-zoomlabel", type: "button", title: "Fit to width" }, "Fit");
	const zoomIn = el("button", { class: "nr-btn", type: "button", title: "Zoom in" }, "+");
	const copyBtn = el("button", { class: "nr-btn", type: "button", title: "Copy file path (paste it into a session to attach)" }, "⧉");
	const closeBtn = el("button", { class: "nr-btn", type: "button", title: "Close panel", "aria-label": "Close notes panel" }, "✕");
	const zoomGroup = el("div", { class: "nr-zoom" }, zoomOut, zoomLabel, zoomIn);
	const head = el("header", { class: "nr-head" }, filesBtn, title, pageInfo, zoomGroup, copyBtn, closeBtn);

	const search = el("input", { class: "nr-search", type: "search", placeholder: "Search file names…", "aria-label": "Search notes" });
	const tree = el("div", { class: "nr-tree", role: "tree", "aria-label": "Notes folder" });
	const rootLine = el("div", { class: "nr-rootline" });
	const files = el("nav", { class: "nr-files" }, search, tree, rootLine);
	const view = el("section", { class: "nr-view", tabindex: "-1" });
	const body = el("div", { class: "nr-body" }, files, view);
	const panel = el("aside", { class: "nr-panel", "aria-label": "Notes reader" }, resize, head, body);

	// ---------- docking ----------
	let dockHost = null;
	const findHost = () => document.querySelector("body div.flex.h-dvh") || document.body;
	function clampWidth(w) {
		const max = Math.max(MIN_WIDTH, window.innerWidth - 380);
		return Math.min(Math.max(MIN_WIDTH, Math.round(w)), max);
	}
	function applyDock() {
		const width = clampWidth(state.width);
		document.documentElement.style.setProperty("--nr-width", width + "px");
		if (state.open) {
			if (!panel.isConnected) document.body.append(panel);
			const host = findHost();
			if (dockHost && dockHost !== host) dockHost.classList.remove("nr-docked-host");
			dockHost = host;
			host.classList.add("nr-docked-host");
		} else {
			panel.remove();
			dockHost?.classList.remove("nr-docked-host");
			dockHost = null;
		}
	}
	function setOpen(open) {
		state.open = open;
		applyDock();
		saveStore(state);
		if (open) {
			if (!tree.childElementCount) refreshTree();
			if (state.current && !view.childElementCount) openFile(state.current, { keepFiles: true });
			renderMode();
		}
	}
	// React may re-render the layout row; keep the dock class attached.
	const hostObserver = new MutationObserver(() => {
		if (state.open && (!dockHost || !dockHost.isConnected || !dockHost.classList.contains("nr-docked-host"))) applyDock();
	});
	hostObserver.observe(document.body, { childList: true, subtree: false, attributes: false });
	const onWinResize = () => { if (state.open) applyDock(); };
	window.addEventListener("resize", onWinResize);

	// Drag to resize.
	resize.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		resize.setPointerCapture(e.pointerId);
		panel.classList.add("nr-resizing");
		const move = (ev) => { state.width = clampWidth(window.innerWidth - ev.clientX); applyDock(); };
		const up = () => {
			resize.removeEventListener("pointermove", move);
			resize.removeEventListener("pointerup", up);
			panel.classList.remove("nr-resizing");
			saveStore(state);
			currentViewer?.relayout?.();
		};
		resize.addEventListener("pointermove", move);
		resize.addEventListener("pointerup", up);
	});
	resize.addEventListener("keydown", (e) => {
		if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
		e.preventDefault();
		state.width = clampWidth(state.width + (e.key === "ArrowLeft" ? 40 : -40));
		applyDock(); saveStore(state); currentViewer?.relayout?.();
	});

	// ---------- files / tree ----------
	const childCache = new Map();
	function renderMode() {
		panel.classList.toggle("nr-show-files", state.showFiles || !state.current);
		filesBtn.textContent = state.showFiles && state.current ? "← Back" : "☰ Files";
		filesBtn.title = state.showFiles && state.current ? "Back to the open file" : "Show files";
	}
	filesBtn.addEventListener("click", () => {
		state.showFiles = !(state.showFiles && state.current);
		renderMode(); saveStore(state);
		if (state.showFiles) search.focus();
	});

	async function listDir(rel) {
		if (childCache.has(rel)) return childCache.get(rel);
		const res = await ctx.call("list", { rel });
		state.root = res.root;
		rootLine.textContent = res.root;
		rootLine.title = "Notes folder. Change it in this plugin's settings.";
		childCache.set(rel, res.entries);
		return res.entries;
	}
	function row(entry, depth) {
		const isDir = entry.type === "dir";
		const expanded = isDir && state.expanded.has(entry.rel);
		const caret = el("span", { class: "nr-caret" }, isDir ? (expanded ? "▾" : "▸") : "");
		const r = el("div", {
			class: "nr-row" + (state.current?.rel === entry.rel ? " nr-active" : ""),
			role: "treeitem", tabindex: "0", title: entry.rel,
			"aria-expanded": isDir ? String(expanded) : undefined,
			style: `padding-left:${8 + depth * 14}px`,
		}, caret, el("span", { class: "nr-icon" }, KIND_ICON[entry.kind] || KIND_ICON.other), el("span", { class: "nr-name" }, entry.name));
		const activate = async () => {
			if (isDir) {
				if (state.expanded.has(entry.rel)) state.expanded.delete(entry.rel); else state.expanded.add(entry.rel);
				saveStore(state);
				await renderTree();
			} else openFile({ rel: entry.rel, name: entry.name, kind: entry.kind });
		};
		r.addEventListener("click", activate);
		r.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
		return r;
	}
	async function appendLevel(container, rel, depth) {
		const entries = await listDir(rel);
		for (const entry of entries) {
			container.append(row(entry, depth));
			if (entry.type === "dir" && state.expanded.has(entry.rel)) await appendLevel(container, entry.rel, depth + 1);
		}
	}
	let treeToken = 0;
	async function renderTree() {
		const token = ++treeToken;
		const frag = document.createDocumentFragment();
		try {
			if (search.value.trim()) {
				const { results } = await ctx.call("find", { query: search.value });
				if (token !== treeToken) return;
				if (!results.length) frag.append(el("div", { class: "nr-empty" }, "No matching files."));
				for (const r of results) {
					const item = row(r, 0);
					item.querySelector(".nr-name").textContent = r.rel;
					frag.append(item);
				}
			} else {
				await appendLevel(frag, "", 0);
				if (token !== treeToken) return;
			}
		} catch (error) {
			if (token !== treeToken) return;
			frag.append(el("div", { class: "nr-error" }, String(error?.message || error)));
		}
		const scroll = tree.scrollTop;
		tree.replaceChildren(frag);
		tree.scrollTop = scroll;
	}
	function refreshTree() { childCache.clear(); return renderTree(); }
	let searchTimer = 0;
	search.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderTree, 200); });

	// ---------- viewers ----------
	let currentViewer = null; // { dispose(), relayout?(), zoom? }
	let openToken = 0;
	function setZoomUi(visible) {
		zoomGroup.hidden = !visible;
		zoomLabel.textContent = state.zoom === "fit" ? "Fit" : Math.round(state.zoom * 100) + "%";
	}
	async function openFile(file, { keepFiles = false } = {}) {
		const token = ++openToken;
		currentViewer?.dispose(); currentViewer = null;
		state.current = file;
		if (!keepFiles) state.showFiles = false;
		saveStore(state);
		renderMode();
		title.textContent = file.name;
		title.title = file.rel;
		pageInfo.textContent = "";
		setZoomUi(false);
		tree.querySelectorAll(".nr-row.nr-active").forEach((n) => n.classList.remove("nr-active"));
		[...tree.querySelectorAll(".nr-row")].find((n) => n.title === file.rel)?.classList.add("nr-active");
		view.replaceChildren(el("div", { class: "nr-loading" }, "Loading…"));
		let data;
		try { data = await ctx.call("read", { rel: file.rel }); }
		catch (error) {
			if (token === openToken) view.replaceChildren(el("div", { class: "nr-error" }, String(error?.message || error)));
			return;
		}
		if (token !== openToken) return;
		view.replaceChildren();
		view.scrollTop = 0;
		try {
			if (data.kind === "pdf") currentViewer = await pdfViewer(data, token);
			else if (data.kind === "markdown") currentViewer = markdownViewer(data.text);
			else if (data.kind === "text") currentViewer = textViewer(data.text);
			else if (data.kind === "html") currentViewer = htmlViewer(data.text);
			else if (data.kind === "image") currentViewer = imageViewer(data);
			else view.append(el("div", { class: "nr-empty" }, "This file type can't be previewed here."));
		} catch (error) {
			if (token === openToken) view.replaceChildren(el("div", { class: "nr-error" }, "Could not open file: " + String(error?.message || error)));
		}
	}
	function markdownViewer(text) {
		const controller = new AbortController();
		const box = el("div", { class: "nr-md" });
		view.append(box);
		const handle = ctx.ui.mountMarkdown(box, { text }, { signal: controller.signal });
		return { dispose() { handle.dispose(); controller.abort(); } };
	}
	function textViewer(text) {
		view.append(el("pre", { class: "nr-text" }, text));
		return { dispose() {} };
	}
	// Sandboxed with no permissions: the page's scripts do not run, and it gets no app access.
	function htmlViewer(text) {
		const frame = el("iframe", { class: "nr-html", sandbox: "", title: state.current?.name || "HTML file" });
		frame.srcdoc = text;
		view.append(frame);
		return { dispose() {} };
	}
	function imageViewer(data) {
		const url = URL.createObjectURL(new Blob([base64ToBytes(data.base64)], { type: data.mime }));
		view.append(el("img", { class: "nr-img", src: url, alt: state.current?.name || "" }));
		return { dispose() { URL.revokeObjectURL(url); } };
	}
	async function pdfViewer(data, token) {
		const lib = await loadPdfjs();
		const task = lib.getDocument({
			data: base64ToBytes(data.base64),
			standardFontDataUrl: assetUrl("assets/pdfjs/standard_fonts/"),
			cMapUrl: assetUrl("assets/pdfjs/cmaps/"), cMapPacked: true,
			isEvalSupported: false,
		});
		const doc = await task.promise;
		const destroy = () => { task.destroy?.(); };
		if (token !== openToken) { destroy(); throw new Error("superseded"); }
		const pagesBox = el("div", { class: "nr-pages" });
		view.append(pagesBox);
		const first = await doc.getPage(1);
		const baseVp = first.getViewport({ scale: 1 });
		const pages = [];
		for (let i = 1; i <= doc.numPages; i++) {
			const box = el("div", { class: "nr-page", "data-page": i });
			pagesBox.append(box);
			pages.push({ n: i, box, rendered: 0, task: null, size: null });
		}
		// The view is hidden while the file list shows; size pages for the panel width then.
		const viewWidth = () => view.clientWidth || panel.clientWidth || state.width;
		const scaleFor = (vp) => state.zoom === "fit" ? Math.max(0.2, (viewWidth() - 24) / vp.width) : state.zoom;
		const sizeBoxes = () => {
			for (const p of pages) {
				const vp = p.size || baseVp;
				const s = scaleFor(vp);
				p.box.style.width = Math.floor(vp.width * s) + "px";
				p.box.style.height = Math.floor(vp.height * s) + "px";
			}
		};
		let generation = 1;
		async function renderPage(p) {
			if (p.rendered === generation || p.task) return;
			const gen = generation;
			p.task = (async () => {
				const page = await doc.getPage(p.n);
				const vp1 = page.getViewport({ scale: 1 });
				p.size = vp1;
				const scale = scaleFor(vp1);
				const vp = page.getViewport({ scale });
				const dpr = window.devicePixelRatio || 1;
				const canvas = el("canvas", { class: "nr-canvas" });
				canvas.width = Math.floor(vp.width * dpr);
				canvas.height = Math.floor(vp.height * dpr);
				canvas.style.width = Math.floor(vp.width) + "px";
				canvas.style.height = Math.floor(vp.height) + "px";
				await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }).promise;
				const textDiv = el("div", { class: "textLayer" });
				textDiv.style.setProperty("--total-scale-factor", String(scale));
				try {
					const tl = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport: vp });
					await tl.render();
				} catch { /* text selection is optional */ }
				if (gen !== generation) return;
				p.box.style.width = Math.floor(vp.width) + "px";
				p.box.style.height = Math.floor(vp.height) + "px";
				p.box.replaceChildren(canvas, textDiv);
				p.rendered = gen;
			})().catch(() => {}).finally(() => { p.task = null; if (p.rendered !== generation && visible.has(p)) renderPage(p); });
		}
		const visible = new Set();
		const io = new IntersectionObserver((items) => {
			for (const it of items) {
				const p = pages[Number(it.target.dataset.page) - 1];
				if (it.isIntersecting) { visible.add(p); renderPage(p); } else visible.delete(p);
			}
		}, { root: view, rootMargin: "800px 0px" });
		pages.forEach((p) => io.observe(p.box));
		sizeBoxes();
		const updatePageInfo = () => {
			const top = view.scrollTop + view.clientHeight / 3;
			let cur = 1;
			for (const p of pages) { if (p.box.offsetTop <= top) cur = p.n; else break; }
			pageInfo.textContent = `${cur} / ${doc.numPages}`;
		};
		view.addEventListener("scroll", updatePageInfo, { passive: true });
		updatePageInfo();
		setZoomUi(true);
		function relayout() {
			const ratio = view.scrollHeight ? view.scrollTop / view.scrollHeight : 0;
			generation++;
			sizeBoxes();
			view.scrollTop = ratio * view.scrollHeight;
			for (const p of visible) renderPage(p);
			setZoomUi(true);
		}
		let lastWidth = viewWidth(), roTimer = 0;
		const ro = new ResizeObserver(() => {
			if (state.zoom !== "fit" || !view.clientWidth || Math.abs(view.clientWidth - lastWidth) < 4) return;
			lastWidth = view.clientWidth;
			clearTimeout(roTimer); roTimer = setTimeout(relayout, 150);
		});
		ro.observe(view);
		return {
			relayout,
			dispose() { io.disconnect(); ro.disconnect(); clearTimeout(roTimer); view.removeEventListener("scroll", updatePageInfo); generation = -1; destroy(); },
		};
	}
	function changeZoom(next) {
		state.zoom = next; saveStore(state);
		currentViewer?.relayout?.();
	}
	const effectiveZoom = () => (state.zoom === "fit" ? currentFitScale() : state.zoom);
	zoomIn.addEventListener("click", () => changeZoom(Math.min(4, Math.round((effectiveZoom() + 0.15) * 100) / 100)));
	zoomOut.addEventListener("click", () => changeZoom(Math.max(0.3, Math.round((effectiveZoom() - 0.15) * 100) / 100)));
	zoomLabel.addEventListener("click", () => changeZoom("fit"));
	function currentFitScale() {
		const page = view.querySelector(".nr-page");
		// The rendered text layer records the scale its page was drawn at.
		const scale = Number(page?.querySelector(".textLayer")?.style.getPropertyValue("--total-scale-factor"));
		return Number.isFinite(scale) && scale > 0 ? scale : 1;
	}

	copyBtn.addEventListener("click", async () => {
		if (!state.current) return;
		const abs = (state.root ? state.root.replace(/\/$/, "") + "/" : "") + state.current.rel;
		try { await navigator.clipboard.writeText(abs); copyBtn.textContent = "✓"; }
		catch { copyBtn.textContent = "!"; }
		setTimeout(() => { copyBtn.textContent = "⧉"; }, 1200);
	});
	closeBtn.addEventListener("click", () => setOpen(false));

	// Other local plugins (e.g. Notebook source links) can ask the reader to open a
	// library file: window.dispatchEvent(new CustomEvent("learnharness:open-source",
	// { detail: { rel: "Electrodynamics/ED-19.pdf", page: 3 } })). rel is relative to
	// the notes folder; the backend still refuses anything outside it.
	const onOpenSource = async (event) => {
		const d = event.detail || {};
		if (typeof d.rel !== "string" || !d.rel) return;
		setOpen(true);
		const name = d.rel.split("/").pop();
		await openFile({ rel: d.rel, name, type: "file", kind: "other" });
		const page = Number(d.page);
		if (Number.isInteger(page) && page > 0) view.querySelector(`.nr-page[data-page="${page}"]`)?.scrollIntoView({ block: "start" });
	};
	window.addEventListener("learnharness:open-source", onOpenSource);

	// ---------- host integration ----------
	ctx.registerAction({
		id: "toggle-notes",
		name: "Notes reader",
		icon: ICON_BOOK,
		shortcut: { scope: "app", defaultBinding: "mod+shift+e" },
		run: () => setOpen(!state.open),
	});
	ctx.placeAction({ id: "toggle-notes-sidebar", actionId: "toggle-notes", location: "sidebar" });
	ctx.placeAction({ id: "toggle-notes-session", actionId: "toggle-notes", location: "top-bar", sessions: ["teaching", "practice"] });
	ctx.placeAction({ id: "toggle-notes-graph", actionId: "toggle-notes", location: "graph" });

	const settings = ctx.registerSettings({ rows: [] });
	function publishSettings(root) {
		settings.update({ rows: [{
			key: "root", type: "text", label: "Notes folder",
			description: "Absolute path of the folder the reader panel browses. Files are only read, never changed.",
			value: root,
			validate: (v) => (v.trim().startsWith("/") ? undefined : "Enter an absolute path, e.g. /home/you/Notes"),
			onChange: async (value) => {
				const saved = await ctx.call("config.set", { root: value });
				publishSettings(saved.root);
				if (state.current) { state.current = null; currentViewer?.dispose(); currentViewer = null; view.replaceChildren(); title.textContent = ""; }
				state.expanded.clear(); saveStore(state);
				if (state.open) { renderMode(); refreshTree(); }
			},
		}] });
	}
	ctx.call("config.get").then((c) => publishSettings(c.root), () => publishSettings(""));

	applyDock();
	if (state.open) { refreshTree(); if (state.current) openFile(state.current, { keepFiles: state.showFiles }); renderMode(); }

	return () => {
		currentViewer?.dispose();
		hostObserver.disconnect();
		window.removeEventListener("resize", onWinResize);
		window.removeEventListener("learnharness:open-source", onOpenSource);
		clearTimeout(searchTimer);
		panel.remove();
		dockHost?.classList.remove("nr-docked-host");
		document.documentElement.style.removeProperty("--nr-width");
	};
}
