import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";

const pwPath = "C:/Users/phamn/chup-giao-dien/pw/node_modules/playwright/index.mjs";
const chromePath = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { chromium } = await import(pathToFileURL(pwPath).href);

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const backendSrc = path.join(repoRoot, "backend");
const distDir = path.join(repoRoot, "dist");
assert(fs.existsSync(path.join(distDir, "index.html")), "dist/index.html missing — run npm run build first");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w1-viewport-zoom-"));
process.env = {
  TEMP: os.tmpdir(),
  TMP: os.tmpdir(),
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  NODE_ENV: "test",
  TEST_ACCOUNTS: "1",
  DATABASE_URL: "",
  AI_PROVIDER: "off",
  SERPAPI_KEY: "test-only",
};

const mime = (p) => {
  if (p.endsWith(".html")) return "text/html; charset=utf-8";
  if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (p.endsWith(".css")) return "text/css; charset=utf-8";
  if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
  if (p.endsWith(".png")) return "image/png";
  if (p.endsWith(".svg")) return "image/svg+xml";
  if (p.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
};

let server;
let browser;
const realFetch = globalThis.fetch;

try {
  for (const f of fs.readdirSync(backendSrc)) {
    if (f.endsWith(".js") || ["package.json", "catalog"].includes(f)) {
      fs.cpSync(path.join(backendSrc, f), path.join(temp, f), { recursive: true });
    }
  }
  fs.symlinkSync(path.join(backendSrc, "node_modules"), path.join(temp, "node_modules"), "junction");
  const entry = path.join(temp, "server.js");
  fs.writeFileSync(
    entry,
    fs.readFileSync(entry, "utf8")
      .replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
      .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"),
  );
  process.chdir(temp);
  server = (await import(pathToFileURL(entry).href)).listener;
  if (!server.listening) await once(server, "listening");
  const apiBase = `http://127.0.0.1:${server.address().port}`;

  for (let i = 0; i < 100; i++) {
    const r = await realFetch(`${apiBase}/api/auth/me`);
    await r.text();
    if (r.ok) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const loginRes = await realFetch(`${apiBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "nhanvientb", password: "Test@2026" }),
  });
  assert.equal(loginRes.status, 200, "login nhanvientb");
  const cookiePair = loginRes.headers.get("set-cookie").split(";")[0];

  const meta = await (await realFetch(`${apiBase}/api/privacy/meta`)).json();
  const consentRes = await realFetch(`${apiBase}/api/privacy/consent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: cookiePair },
    body: JSON.stringify({ version: meta.version }),
  });
  assert.equal(consentRes.status, 200, "privacy consent");

  browser = await chromium.launch({
    headless: true,
    executablePath: fs.existsSync(chromePath) ? chromePath : undefined,
  });

  // 4 profiles: desktop 1366x768, desktop 1440x900, mobile 390x844,
  // and 200%-reflow simulation for 1366x768 (CSS viewport 683x384, deviceScaleFactor 2).
  const PROFILES = [
    { name: "desktop-1366", viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, zoom200Sim: false },
    { name: "desktop-1440", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, zoom200Sim: false },
    { name: "mobile-390", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, zoom200Sim: false },
    { name: "zoom-200-reflow-sim-1366", viewport: { width: 683, height: 384 }, deviceScaleFactor: 2, zoom200Sim: true },
  ];

  const ROUTES = [
    { hash: "#admin/danh-muc", waitFor: "tbody tr" },
    { hash: "#admin/bao-cao", waitFor: "h1" },
    { hash: "#admin/so-sach", waitFor: "h1" },
    { hash: "#admin/toi-thieu", waitFor: "h1" },
    { hash: "#admin/ghi-giam", waitFor: "h1" },
    { hash: "#muon", waitFor: "h1" },
  ];

  const failures = [];
  for (const prof of PROFILES) {
    const context = await browser.newContext({
      viewport: prof.viewport,
      deviceScaleFactor: prof.deviceScaleFactor,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await page.route("**/*", async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.hostname !== "school.test") return route.abort();
      if (!u.pathname.startsWith("/api/")) {
        const rel = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\/+/, "");
        const fp = path.join(distDir, rel);
        const finalPath = fs.existsSync(fp) && fs.statSync(fp).isFile() ? fp : path.join(distDir, "index.html");
        return route.fulfill({ status: 200, contentType: mime(finalPath), body: fs.readFileSync(finalPath) });
      }
      const upstream = await realFetch(`${apiBase}${u.pathname}${u.search}`, {
        method: req.method(),
        headers: { "Content-Type": req.headers()["content-type"] || "application/json", cookie: cookiePair },
        body: ["GET", "HEAD"].includes(req.method()) ? undefined : req.postData(),
      });
      return route.fulfill({
        status: upstream.status,
        contentType: upstream.headers.get("content-type") || "application/json",
        body: Buffer.from(await upstream.arrayBuffer()),
      });
    });

    for (const r of ROUTES) {
      await page.goto(`http://school.test/${r.hash}`, { waitUntil: "networkidle" });
      await page.locator(r.waitFor).first().waitFor({ state: "visible", timeout: 10000 });
      await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
      const metrics = await page.evaluate(() => {
        const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
        const h1 = document.querySelector("h1");
        const ws = document.querySelector(".workspace");
        const btns = Array.from(document.querySelectorAll(".workspace button")).filter((b) => {
          const rect = b.getBoundingClientRect();
          const cs = getComputedStyle(b);
          if (rect.width <= 0 || rect.height <= 0 || cs.display === "none" || cs.visibility === "hidden") return false;
          let p = b.parentElement;
          while (p) {
            const pcs = getComputedStyle(p);
            if (/(auto|scroll|hidden)/.test(pcs.overflowY)) {
              const pr = p.getBoundingClientRect();
              if (rect.bottom > pr.bottom - 1 || rect.top < pr.top + 1) return false;
            }
            p = p.parentElement;
          }
          return rect.top >= 0 && rect.bottom <= window.innerHeight && rect.left >= 0 && rect.right <= window.innerWidth;
        });
        const occluded = [];
        const shortBtns = [];
        for (const b of btns) {
          const rect = b.getBoundingClientRect();
          if (rect.height < 43.5 && !b.closest("aside")) {
            shortBtns.push({ text: (b.innerText || b.getAttribute("aria-label") || "").trim().slice(0, 30), h: Math.round(rect.height) });
          }
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          if (hit && !b.contains(hit) && !hit.contains(b)) {
            occluded.push({
              btn: (b.innerText || b.getAttribute("aria-label") || "").trim().slice(0, 35),
              by: (hit.tagName + " " + (hit.innerText || hit.getAttribute("aria-label") || "")).trim().slice(0, 40),
            });
          }
        }
        return {
          overflowX,
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          hasWorkspace: Boolean(ws),
          h1Text: h1 ? h1.innerText.trim() : "",
          occluded,
          shortBtns: shortBtns.slice(0, 5),
        };
      });

      if (!metrics.hasWorkspace) failures.push(`${prof.name} ${r.hash}: missing .workspace`);
      if (metrics.overflowX) failures.push(`${prof.name} ${r.hash}: overflowX (${metrics.scrollW} > ${metrics.innerW})`);
      if (metrics.occluded.length) failures.push(`${prof.name} ${r.hash}: occluded buttons ${JSON.stringify(metrics.occluded)}`);
      if (metrics.shortBtns.length) failures.push(`${prof.name} ${r.hash}: workspace buttons < 44px ${JSON.stringify(metrics.shortBtns)}`);

      // At 200%-reflow simulation & mobile, also verify modal + confirm button fit and remain clickable without occlusion
      if ((prof.zoom200Sim || prof.name === "mobile-390") && r.hash === "#admin/danh-muc") {
        const delBtn = page.locator("tbody tr").first().getByRole("button", { name: "Xóa" });
        await delBtn.scrollIntoViewIfNeeded();
        await delBtn.click();
        const dlg = page.getByRole("dialog").first();
        await dlg.waitFor({ state: "visible", timeout: 5000 });
        const dlgMetrics = await page.evaluate(() => {
          const d = document.querySelector('[role="dialog"]');
          if (!d) return { missing: true };
          const dr = d.getBoundingClientRect();
          const confirmBtn = Array.from(d.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Xóa");
          const cancelBtn = Array.from(d.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Hủy");
          const cr = confirmBtn?.getBoundingClientRect();
          const hit = cr ? document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2) : null;
          return {
            missing: false,
            overflowX: d.scrollWidth > d.clientWidth + 2 || dr.right > window.innerWidth + 2 || dr.left < -2,
            confirmVisible: Boolean(cr && cr.width > 0 && cr.height >= 40 && cr.bottom <= window.innerHeight + 2),
            confirmOccluded: Boolean(confirmBtn && hit && !confirmBtn.contains(hit) && !hit.contains(confirmBtn)),
            hasCancel: Boolean(cancelBtn),
          };
        });
        if (dlgMetrics.missing) failures.push(`${prof.name} modal: missing [role=dialog]`);
        else {
          if (dlgMetrics.overflowX) failures.push(`${prof.name} modal: horizontal overflow`);
          if (!dlgMetrics.confirmVisible) failures.push(`${prof.name} modal: confirm button not visible in viewport`);
          if (dlgMetrics.confirmOccluded) failures.push(`${prof.name} modal: confirm button occluded`);
          if (!dlgMetrics.hasCancel) failures.push(`${prof.name} modal: cancel button missing`);
        }
        await dlg.getByRole("button", { name: "Hủy" }).click();
        await dlg.waitFor({ state: "hidden", timeout: 5000 });
      }
    }

    if (pageErrors.length) failures.push(`${prof.name}: pageErrors ${JSON.stringify(pageErrors)}`);
    await context.close();
  }

  assert.equal(failures.length, 0, "Viewport/Zoom regression failures:\n" + failures.join("\n"));
  console.log("PASS w1-viewport-zoom-regression (1366x768, 1440x900, 390x844, zoom-200-reflow-sim-1366 + modal/confirm)");
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  process.chdir(os.tmpdir());
  const p = path.resolve(temp);
  if (path.dirname(p) === path.resolve(os.tmpdir()) && path.basename(p).startsWith("w1-viewport-zoom-")) {
    fs.rmSync(p, { recursive: true, force: true });
  }
}
