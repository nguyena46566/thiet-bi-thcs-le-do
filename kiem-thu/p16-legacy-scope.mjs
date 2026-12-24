import assert from "node:assert/strict";
import { proposalForGroup } from "../backend/rolepages.js";

const proposal = {
  items: [
    { subjectId: "hoa-hoc", equipmentId: "chem-1", name: "Máy đo", quantity: 1, estPrice: 1 },
    { subjectId: "toan-hoc", equipmentId: "math-1", name: "Máy đo", quantity: 1, estPrice: 1 },
    { subjectId: "hoa-hoc", name: "Ống nghiệm", quantity: 1, estPrice: 1 },
    { subjectId: "toan-hoc", name: "Ống nghiệm", quantity: 1, estPrice: 1 }
  ],
  staffCheck: { stockSnapshot: [
    { equipmentId: "chem-1", name: "Máy đo", qtyGood: 2 },
    { equipmentId: "math-1", name: "Máy đo", qtyGood: 9 },
    { name: "Ống nghiệm", qtyGood: 7 },
    { subjectId: "hoa-hoc", name: "Hóa", qtyGood: 3 },
    { subjectId: "toan-hoc", name: "Toán", qtyGood: 8 }
  ], duplicateWarnings: [{ private: true }] }
};
const result = proposalForGroup(proposal, "Tổ Khoa học tự nhiên");
assert.deepEqual(result.staffCheck.stockSnapshot.map(x => x.qtyGood), [2, 3]);
assert.deepEqual(result.staffCheck.duplicateWarnings, []);
assert.deepEqual(proposalForGroup(proposal, "Tổ Toán – Tin").staffCheck.stockSnapshot.map(x => x.qtyGood), [9, 8]);
console.log("PASS p16-legacy-scope");
