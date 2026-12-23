import assert from "node:assert/strict";
import os from "node:os";
process.env = { PATH: process.env.PATH || "", SystemRoot: process.env.SystemRoot || "", TEMP: os.tmpdir(), TMP: os.tmpdir(), NODE_ENV: "test", DATABASE_URL: "", AI_PROVIDER: "off" };
const { setEquipmentCatalog, analyzeShortages } = await import("../backend/equipment.js");
const base = { subjectId: "hoa-hoc", kind: "Hóa chất", qtyGood: 0, minStock: 3 };
setEquipmentCatalog([
  { ...base, id: "low", name: "Low", qtyGood: 1 },
  { ...base, id: "empty", name: "Empty", minStock: 0, qtyConsumed: 2 },
  { ...base, id: "new", name: "New", minStock: 0 },
  { ...base, id: "expired", name: "Expired", qtyGood: 5, expired: true },
  { ...base, id: "ordered", name: "Ordered" },
  { ...base, id: "ok", name: "OK", qtyGood: 5 },
  { ...base, id: "device", name: "Device", kind: "Thiết bị" },
]);
const report = analyzeShortages({ proposals: [{ status: "Đã duyệt", items: [{ equipmentId: "ordered", quantity: 3 }] }] });
const byId = new Map(report.items.map(x => [x.id, x]));
assert.equal(byId.get("low").netShortage, 2);
assert.equal(byId.get("empty").netShortage, 1);
assert.equal(byId.get("expired").netShortage, 3);
assert.equal(byId.get("ordered").netShortage, 0);
for (const id of ["new", "ok", "device"]) assert.equal(byId.has(id), false);
console.log("PASS consumable-reorder");
