import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";
const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "qa-render-fixes-"));
process.env = { TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
  NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off", SERPAPI_KEY: "test-only" };
const realFetch = globalThis.fetch;
let server, mode = "ok";
try {
  for (const f of fs.readdirSync(root)) if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f))
    fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true });
  const entry = path.join(temp, "server.js");
  const src = fs.readFileSync(entry, "utf8");
  assert(src.includes("app.listen(PORT,"));
  fs.writeFileSync(entry, src.replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",')
    .replace("DB_INIT_TIMEOUT_MS)),", "DB_INIT_TIMEOUT_MS).unref()),"));
  process.chdir(temp);
  server = (await import(pathToFileURL(entry).href)).listener;
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  for (let i = 0; i < 100; i++) { const r = await realFetch(base + "auth/me"); await r.text(); if (r.ok) break; await new Promise(r => setTimeout(r, 100)); }
  let lastQuery = "";
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith("https://serpapi.com/")) return realFetch(url, opts);
    lastQuery = new URL(url).searchParams.get("q");
    if (mode === "timeout") throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    if (mode === "network") throw new TypeError("network");
    if (mode === "relevance") return Response.json({ shopping_results: [
      { title: "Giấy lọc trà", source: "A", link: "https://a.example/a", extracted_price: 10 },
      { title: "Tô giấy thí nghiệm", source: "B", link: "https://b.example/b", extracted_price: 20 },
      { title: "Giay loc dinh tinh thi nghiem", source: "C", link: "https://c.example/c", extracted_price: 30 }
    ] });
    return Response.json({ shopping_results: [
      { title: "Copper sulfate phòng thí nghiệm", source: "Shopee", link: "https://shopee.vn/a", extracted_price: 100 },
      { title: "Copper sulfate", source: "shopee.vn", link: "https://shopee.vn/b", extracted_price: 120 },
      { title: "Copper sulfate", source: "Other", link: "https://other.vn/a", extracted_price: 150 },
      { title: "Copper sulfate", source: "Alias", link: "https://other.vn/b", extracted_price: 180 }
    ] });
  };
  async function api(cookie, route, method = "GET", body, expected = 200) {
    const r = await realFetch(base + route, { method, headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json();
    assert.equal(r.status, expected, route + ": " + (data.error || r.status));
    return route === "auth/login" ? r.headers.get("set-cookie").split(";")[0] : data;
  }
  const login = username => api("", "auth/login", "POST", { username, password: "Test@2026" });
  const staff = await login("nhanvientb"), principal = await login("hieutruong"), teacher = await login("giaovien");
  const create = (name, kind, expiry = "") => api(staff, "inventory/equipment", "POST", { name, subjectId: "hoa-hoc", kind, qtyGood: 2, expiry }, 201);
  const chem = await create("Hóa chất thử P10", "Hóa chất", "01/01/2020");
  const supply = await create("Vật tư thử P10", "Vật tư tiêu hao");
  const device = await create("Thiết bị thử P10", "Thiết bị");
  const purchase = (items, status = 201) => api(staff, "inventory/purchases", "POST", { date: "23/12/2026", supplier: "Mẫu", items }, status);
  const row = (id, extra = {}) => ({ equipmentId: id, quantity: 3, unitPrice: 100, ...extra });
  const detail = async id => { const rows = await api(staff, "inventory/equipment"); const equipment = rows.find(r => r.id === id); assert(equipment); return { equipment, lots: equipment.lots }; };
  const first = await purchase([row(chem.id, { expiry: "31/12/2028", lotCode: "lo-p10-a" })]);
  assert.equal(first.items[0].lotCode, "LO-P10-A");
  let d = await detail(chem.id);
  assert.equal(d.equipment.qtyGood, 5); assert.equal(d.equipment.expiry, "31/12/2028");
  assert.equal(d.lots.find(l => l.id === "LO-P10-A").qtyRemaining, 3);
  for (const extra of [{ expiry: "31/02/2028" }, { expiry: "bad" }, { lotCode: "BAD" }])
    await purchase([row(chem.id, extra)], 400);
  await purchase([row(device.id, { expiry: "01/01/2030" })], 400);
  await purchase([row(chem.id, { lotCode: "LO-P10-A" })], 409);
  await purchase([row(chem.id, { lotCode: "LO-P10-B" }), row(supply.id, { lotCode: "LO-P10-B" })], 409);
  d = await detail(chem.id); assert.equal(d.equipment.qtyGood, 5);
  const auto = await purchase([row(supply.id, { expiry: "2029-01-01" })]);
  assert.match(auto.items[0].lotCode, /^LO-/);
  await purchase([row(chem.id, { expiry: "01/01/2027" })]);
  assert.equal((await detail(chem.id)).equipment.expiry, "31/12/2028");
  await purchase([row(chem.id)]);
  assert.equal((await detail(chem.id)).equipment.qtyGood, 11);
  // Lô hết hạn và lô chưa rõ hạn không được tính vào tồn hóa chất có thể xuất.
  const tracked = await api(staff, "inventory/equipment", "POST", {
    name: "Hóa chất thử FEFO", subjectId: "hoa-hoc", kind: "Hóa chất", qtyGood: 0
  }, 201);
  await purchase([
    row(tracked.id, { quantity: 2, expiry: "01/01/2000", lotCode: "LO-FEFO-OLD" }),
    row(tracked.id, { quantity: 3, expiry: "31/12/2090", lotCode: "LO-FEFO-LATE" }),
    row(tracked.id, { quantity: 2, expiry: "31/12/2080", lotCode: "LO-FEFO-EARLY" }),
    row(tracked.id, { quantity: 1, lotCode: "LO-FEFO-UNKNOWN" })
  ]);
  const consume = (quantity, status = 201) => api(staff, "inventory/consume", "POST", { equipmentId: tracked.id, quantity }, status);
  await consume(6, 400);
  assert.equal((await detail(tracked.id)).equipment.qtyGood, 8);
  const issued = await consume(4);
  assert.deepEqual(issued.lots.map(l => [l.lotCode, l.quantity]), [["LO-FEFO-EARLY", 2], ["LO-FEFO-LATE", 2]]);
  const trackedDetail = await detail(tracked.id);
  const remaining = Object.fromEntries(trackedDetail.lots.map(l => [l.id, [l.qtyRemaining, l.qtyConsumed]]));
  assert.deepEqual(remaining, { "LO-FEFO-OLD": [2, 0], "LO-FEFO-LATE": [1, 2], "LO-FEFO-EARLY": [0, 2], "LO-FEFO-UNKNOWN": [1, 0] });
  assert.equal(trackedDetail.equipment.qtyGood, 4);
  const consumptions = await api(staff, "inventory/consumptions");
  assert.deepEqual(consumptions.find(c => c.id === issued.id).lots, issued.lots);
  const changes = await api(staff, "inventory/changes");
  assert.deepEqual(changes.find(c => c.refId === issued.id).lots, issued.lots);
  await consume(2, 400);
  await consume(1);
  await consume(1, 400);
  // Thiết bị/vật tư chưa có lô giữ luồng xuất cũ.
  const legacy = await create("Vật tư thử không lô", "Vật tư tiêu hao");
  const legacyIssue = await api(staff, "inventory/consume", "POST", { equipmentId: legacy.id, quantity: 2 }, 201);
  assert.equal(legacyIssue.lots, undefined);
  assert.equal((await detail(legacy.id)).equipment.qtyGood, 0);
  const search = status => api(staff, "proposals/seller-search?query=" + encodeURIComponent("[MẪU] Copper sulfate (mẫu)") + "&subjectId=hoa-hoc", "GET", undefined, status);
  const offers = await search(200);
  assert.equal(lastQuery, "Copper sulfate"); assert.equal(offers.offers.length, 2); assert(offers.notice);
  mode = "relevance";
  const relevant = await api(staff, "proposals/seller-search?query=" + encodeURIComponent("Giấy lọc thí nghiệm") + "&subjectId=hoa-hoc");
  assert.deepEqual(relevant.offers.map(x => x.seller), ["C"]);
  mode = "timeout"; await search(504);
  mode = "network"; await search(502);
  await api(principal, "proposals/not-found/purchased", "POST", {}, 403);
  await api(teacher, "proposals/not-found/purchased", "POST", {}, 403);
  console.log("PASS qa-render-fixes");
} finally {
  globalThis.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(os.tmpdir());
  const resolved = path.resolve(temp);
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("qa-render-fixes-"))
    fs.rmSync(resolved, { recursive: true, force: true });
}
