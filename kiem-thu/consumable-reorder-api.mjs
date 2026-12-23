import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";
const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "consumable-reorder-"));
process.env = { TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot || "", PATH: process.env.PATH || "", NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off", SERPAPI_KEY: "test-only" };
const originalFetch = globalThis.fetch;
globalThis.fetch = (url, options) => {
  if (String(url).startsWith("https://serpapi.com/")) {
    const shopping_results = Array.from({length: 6}, (_, i) => ({ title: "Vật tư thử " + i, source: "Cửa hàng " + i, product_link: "https://shop" + i + ".example.com/item", extracted_price: 10000 + i }));
    return Promise.resolve(new Response(JSON.stringify({ shopping_results }), { status: 200 }));
  }
  return originalFetch(url, options);
};
let server;
try {
  for (const f of fs.readdirSync(root)) if (f.endsWith(".js") || ["package.json", "node_modules", "catalog"].includes(f))
    fs.cpSync(path.join(root, f), path.join(temp, f), { recursive: true });
  const entry = path.join(temp, "server.js");
  const source = fs.readFileSync(entry, "utf8");
  assert.ok(source.includes("app.listen(PORT,"));
  fs.writeFileSync(entry, source.replace("app.listen(PORT,", 'export const listener = app.listen(0, "127.0.0.1",'));
  const load = name => import(pathToFileURL(path.join(temp, name + ".js")));
  server = (await load("server")).listener;
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  async function api(cookie, route, method = "GET", body, expected = 200) {
    const res = await fetch(base + route, { method, headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    assert.equal(res.status, expected, route + ": " + (data.error || res.status));
    return route === "auth/login" ? res.headers.get("set-cookie").split(";")[0] : data;
  }
  const { TEST_PASSWORD } = await load("users");
  const login = username => api("", "auth/login", "POST", { username, password: TEST_PASSWORD });
  const staff = await login("nhanvientb");
  const { default: db } = await load("database");
  const { refreshCache } = await load("inventory");
  const id = "test-consumable";
  await db.collection("equipment").insert({ id, name: "Vật tư thử", subjectId: "hoa-hoc", kind: "Vật tư tiêu hao", qtyGood: 3, qtyConsumed: 0, minStock: 2, unit: "Hộp" });
  await refreshCache();
  await api(staff, "inventory/consume", "POST", { equipmentId: id, quantity: 2 }, 201);
  const report = await api(staff, "inventory/shortages");
  assert.equal(report.items.find(x => x.id === id).netShortage, 1);
  const suggestions = await api(staff, "proposals/suggest");
  assert.ok(suggestions.some(x => x.equipmentId === id && x.quantity === 1));
  const search = "proposals/seller-search?query=" + encodeURIComponent("Vật tư thử") + "&subjectId=hoa-hoc";
  const result = await api(staff, search);
  assert.equal(result.offers.length, 5);
  const offer = result.offers[0];
  const proposal = await api(staff, "proposals", "POST", { items: [{ name: "Vật tư thử", subjectId: "hoa-hoc", equipmentId: id, quantity: 1, estPrice: offer.price, sellerReference: { ...offer, fetchedAt: result.fetchedAt } }] }, 201);
  assert.equal(proposal.items[0].sellerReference.url, offer.url);
  assert.equal(proposal.items[0].sellerReference.price, offer.price);
  delete process.env.SERPAPI_KEY;
  await api(staff, search, "GET", undefined, 503);
  console.log("PASS consumable-reorder-api: consume, suggestion, five mocked offers, saved reference, missing key");
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
}

