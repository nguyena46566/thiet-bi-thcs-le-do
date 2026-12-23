import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { once } from "node:events";
const root = fileURLToPath(new URL("../backend/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "demo-isolation-"));
process.env = { TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot || "", PATH: process.env.PATH || "", NODE_ENV: "test", TEST_ACCOUNTS: "1", DATABASE_URL: "", AI_PROVIDER: "off" };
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
  const { default: db } = await load("database");
  const { seedDemo, removeDemo } = await load("demo");
  const school = await db.collection("settings").get("school");
  const minlist = await db.collection("minlist").all();
  const seeded = seedDemo();
  await db.collection("equipment").insert({ id: "concurrent-real", name: "Real sentinel", subjectId: "toan-hoc", kind: "Thiết bị", qtyGood: 1 });
  const result = await seeded;
  assert.ok(!result.error, result.error);
  const manifest = await db.collection("settings").get("demoManifest");
  assert.ok(!(manifest.ids.equipment || []).includes("concurrent-real"));
  assert.deepEqual(await db.collection("settings").get("school"), school);
  assert.deepEqual(await db.collection("minlist").all(), minlist);
  const records = await db.records.findAll();
  const sizes = records.filter(r => r.studentCount).map(r => r.studentCount);
  assert.equal(sizes.length, 20);
  assert.equal(sizes.reduce((a,b) => a+b, 0), 722);
  const removed = await removeDemo();
  assert.ok(!removed.error);
  assert.ok(await db.collection("equipment").get("concurrent-real"));
  assert.deepEqual(await db.collection("settings").get("school"), school);
  assert.deepEqual(await db.collection("minlist").all(), minlist);
  assert.equal(await db.collection("settings").get("demoManifest"), null);
  console.log("PASS demo-isolation: 20 classes, 722 students, concurrent real insert preserved, school and minlist unchanged");
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
}

