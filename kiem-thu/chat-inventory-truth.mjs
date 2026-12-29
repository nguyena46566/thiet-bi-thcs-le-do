import assert from "node:assert/strict";
import { setEquipmentCatalog } from "../backend/equipment.js";
import { runTool, inventoryReply } from "../backend/chatTools.js";

const user = { subjects: ["sinh-hoc"] };
const ctx = { user, evidence: {} };
setEquipmentCatalog([
  { id: "eye", subjectId: "sinh-hoc", name: "Mô hình mắt", stock: 2, location: "Tủ Sinh 2" },
  { id: "dna", subjectId: "sinh-hoc", name: "Mô hình DNA", stock: 0 },
  { id: "repair", subjectId: "sinh-hoc", name: "Kính", stock: 3, condition: "Đang sửa" },
  { id: "secret", subjectId: "vat-li", name: "Cân", stock: 4, location: "Tủ ẩn" },
]);
const invented = "Trong kho còn 8 bộ DNA ở Tủ B2.";
assert.doesNotMatch(inventoryReply(invented, ctx), /8|B2/);
const output = await runTool("search_equipment", {}, ctx);
assert.doesNotMatch(JSON.stringify(output), /Tủ|secret|location/);
const reply = inventoryReply(invented, ctx);
assert.match(reply, /Mô hình mắt .*: 2 .*Tủ Sinh 2/);
assert.match(reply, /Mô hình DNA .*: 0 \(không thể mượn\).*chưa cập nhật/);
assert.match(reply, /Kính .*: 0 \(không thể mượn\)/);
assert.doesNotMatch(reply, /B2|Tủ ẩn|8 bộ/);
ctx.evidence = { schedule: { borrowDate: "01/01/2030", returnDate: "01/01/2030",
  items: [{ equipmentId: "eye", available: 1 }] } };
assert.match(inventoryReply("Có 9 chiếc.", ctx), /còn trống theo lịch: 1/);
ctx.evidence.schedule.items[0].equipmentId = "secret";
assert.doesNotMatch(inventoryReply(invented, ctx), /Tủ ẩn|Cân/);
console.log("PASS chat-inventory-truth");
