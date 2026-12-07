#!/usr/bin/env node
// Usage: pmrem-ktx2 [--out DIR] [--browser PATH] [--angle BACKEND] map.hdr|map.exr ...
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import puppeteer from "puppeteer";
import { encodeKTX2 } from "../lib/ktx2.mjs";

const { values: opts, positionals: inputs } = parseArgs({
	allowPositionals: true,
	options: {
		out: { type: "string", short: "o" },
		browser: { type: "string" },
		angle: { type: "string" },
		help: { type: "boolean", short: "h" },
	},
});
if (opts.help || inputs.length === 0) {
	console.log(`Usage: pmrem-ktx2 [options] map.hdr|map.exr ...

Pre-filters equirectangular HDR maps with three.js's PMREMGenerator and writes each
CubeUV atlas as an RGB9E5 + zstd KTX2 file (map.ktx2).

  -o, --out DIR       output directory (default: next to each input)
  --browser PATH      Chrome/Chromium to use instead of puppeteer's
  --angle BACKEND     ANGLE backend (e.g. gl-egl, vulkan), if headless WebGL doesn't use your GPU`);
	process.exit(inputs.length === 0 && !opts.help ? 1 : 0);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(here, "../package.json"), "utf8"));
const threeDir = path.dirname(fileURLToPath(import.meta.resolve("three")));  // .../three/build
const threeRoot = path.dirname(threeDir);

const page = `<!doctype html><script type="importmap">{"imports":{
	"three": "/three/build/three.module.js", "three/addons/": "/three/examples/jsm/"}}</script>
<script type="module" src="/page.mjs"></script>`;

const outputs = new Map();  // index -> resolve(Buffer)
const server = http.createServer((req, res) => {
	const url = new URL(req.url, "http://localhost");
	const send = (body, type) => { res.writeHead(200, { "content-type": type }); res.end(body); };
	if (url.pathname === "/") return send(page, "text/html");
	if (url.pathname === "/page.mjs") return send(fs.readFileSync(path.join(here, "../lib/page.mjs")), "text/javascript");
	if (url.pathname.startsWith("/three/")) {
		const file = path.join(threeRoot, path.normalize(url.pathname.slice("/three/".length)));
		if (file.startsWith(threeRoot + path.sep) && fs.existsSync(file)) return send(fs.readFileSync(file), "text/javascript");
	}
	let m = url.pathname.match(/^\/input\/(\d+)$/);
	if (m && inputs[m[1]]) return send(fs.readFileSync(inputs[m[1]]), "application/octet-stream");
	m = url.pathname.match(/^\/output\/(\d+)$/);
	if (m && req.method === "POST") {
		const chunks = [];
		req.on("data", c => chunks.push(c));
		req.on("end", () => { outputs.get(m[1])?.(Buffer.concat(chunks)); res.end(); });
		return;
	}
	res.writeHead(404); res.end();
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

const args = ["--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];
if (opts.angle) args.push(`--use-angle=${opts.angle}`);
const browser = await puppeteer.launch({ executablePath: opts.browser, args });
let failed = false;
try {
	const tab = await browser.newPage();
	tab.on("pageerror", e => console.error("page error:", e.message));
	await tab.goto(`http://127.0.0.1:${server.address().port}/`);
	await tab.waitForFunction(() => typeof window.prefilter === "function");

	for (const [i, input] of inputs.entries()) {
		const name = path.basename(input).replace(/\.[^.]+$/, "");
		const out = path.join(opts.out ?? path.dirname(input), `${name}.ktx2`);
		try {
			const received = new Promise(resolve => outputs.set(String(i), resolve));
			const r = await tab.evaluate((i, name) => window.prefilter(i, name), i, path.basename(input));
			const raw = await received;
			const half = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
			const ktx2 = encodeKTX2(half, r.width, r.height, { writer: `pmrem-ktx2 ${pkg.version} / three r${r.revision}` });
			fs.mkdirSync(path.dirname(out), { recursive: true });
			fs.writeFileSync(out, ktx2);
			console.log(`${input} (${r.source.join("×")}) -> ${out} (${r.width}×${r.height} atlas, ${(ktx2.byteLength / 1024).toFixed(0)} KB)`);
			if (i === 0) {
				console.log(`  three r${r.revision}, ${r.renderer}`);
				if (/swiftshader/i.test(r.renderer)) console.log("  (software rendering: fine, just slower)");
			}
		} catch (e) {
			failed = true;
			console.error(`${input}: ${e.message}`);
		}
	}
} finally {
	await browser.close();
	server.close();
}
process.exit(failed ? 1 : 0);
