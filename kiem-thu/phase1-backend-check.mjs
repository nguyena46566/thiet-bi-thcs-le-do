import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "qltb-p1-"));
const tmpBackend = path.join(tmpRoot, "backend");

// Copy backend source (excluding backend/data and node_modules) for 100% isolated temp test
fs.cpSync(path.join(REPO, "backend"), tmpBackend, {
  recursive: true,
  filter: (src) => {
    const base = path.basename(src);
    return base !== "data" && base !== "node_modules";
  },
});
fs.symlinkSync(path.join(REPO, "backend", "node_modules"), path.join(tmpBackend, "node_modules"), "junction");

try {
  const { default: db } = await import(pathToFileURL(path.join(tmpBackend, "database.js")).href);
  const { initInventory, equipmentCol, applyDelta } = await import(pathToFileURL(path.join(tmpBackend, "inventory.js")).href);
  const { committedStock, formatDate, todayVN } = await import(pathToFileURL(path.join(tmpBackend, "equipment.js")).href);
  const { createMaintenance, completeMaintenance, listDisposals, requestDisposal, createDisposal, decideDisposal } = await import(pathToFileURL(path.join(tmpBackend, "operations.js")).href);

  await initInventory();
  const all = await equipmentCol().all();
  assert(all.length >= 60, `expected >=60 equipment, got ${all.length}`);

  const eq = all[0];
  const origGood = eq.qtyGood;
  const admin = { id: "u-admin", name: "NV Thiết bị (test)" };

  // 1. committedStock: add an active borrow of 2 units today
  const todayStr = formatDate(todayVN());
  await db.records.create({
    id: "rec-p1-1",
    subjectId: eq.subjectId,
    status: "Mượn",
    createdAt: new Date().toISOString(),
    teacherName: "Cô Mai",
    className: "8A",
    borrowDate: todayStr,
    returnDate: todayStr,
    items: [{ equipmentId: eq.id, quantity: 2 }],
  });
  const active = await db.records.findActive();
  const held = committedStock(eq, active);
  assert.equal(held, 2, `expected committedStock=2, got ${held}`);

  // 2. createMaintenance from "good" exceeding (qtyGood - held) must be rejected
  const overRes = await createMaintenance(
    { equipmentId: eq.id, quantity: origGood, source: "good", kind: "Bảo dưỡng", date: todayStr, content: "Test vượt mức" },
    admin
  );
  assert(overRes.error, "expected createMaintenance to reject qty > qtyGood - committedStock");

  // 3. createMaintenance within limit succeeds
  const okQty = Math.min(2, Math.max(1, origGood - held));
  const okRes = await createMaintenance(
    { equipmentId: eq.id, quantity: okQty, source: "good", kind: "Bảo dưỡng", date: todayStr, content: "Bảo dưỡng định kỳ" },
    admin
  );
  assert(!okRes.error && okRes.value?.id, `expected createMaintenance OK, got ${JSON.stringify(okRes)}`);

  // 4. completeMaintenance with 1 unrepairable -> goes to qtyBroken + creates pending disposal proposal
  const repaired = Math.max(0, okQty - 1);
  const unrepairable = okQty - repaired;
  const compRes = await completeMaintenance(
    okRes.value.id,
    { repaired, disposed: unrepairable, cost: 50000, note: "1 cái hỏng nặng" },
    admin
  );
  assert(!compRes.error, `completeMaintenance failed: ${JSON.stringify(compRes)}`);
  assert.equal(compRes.value.disposed, 0, "disposed must stay 0 until principal approves");
  assert.equal(compRes.value.proposedDisposal, unrepairable, "proposedDisposal must match unrepairable count");
  assert(compRes.value.disposalId, "disposalId must be created for unrepairable items");

  const eqAfter = await equipmentCol().get(eq.id);
  assert.equal(eqAfter.qtyBroken, (eq.qtyBroken || 0) + unrepairable, "unrepairable must return to qtyBroken");
  assert.equal(eqAfter.qtyDisposed || 0, eq.qtyDisposed || 0, "qtyDisposed must not increment before approval");

  const disposals = await listDisposals();
  const linked = disposals.find((d) => d.id === compRes.value.disposalId);
  assert(linked && linked.status === "Chờ duyệt" && linked.maintenanceId === okRes.value.id, "linked pending disposal proposal missing");

  // 5. requestDisposal & createDisposal from "good" respect committedStock
  const availGood = eqAfter.qtyGood - held;
  const overDisp = await requestDisposal(
    { equipmentId: eq.id, quantity: availGood + 1, source: "good", reason: "Thanh lý", date: todayStr },
    admin
  );
  assert(overDisp.error, "expected requestDisposal(good) to reject qty > qtyGood - committedStock");

  const overDirect = await createDisposal(
    { equipmentId: eq.id, quantity: availGood + 1, source: "good", reason: "Thanh lý", date: todayStr },
    admin
  );
  assert(overDirect.error, "expected createDisposal(good) to reject qty > qtyGood - committedStock");

  // Propose exact available qty, then simulate a new borrow -> decideDisposal must reject (409)
  const exactReq = await requestDisposal(
    { equipmentId: eq.id, quantity: availGood, source: "good", reason: "Thanh lý", date: todayStr },
    admin
  );
  assert(!exactReq.error && exactReq.value?.id, `expected requestDisposal(exact=${availGood}) OK, got ${JSON.stringify(exactReq)}`);

  await db.records.create({
    id: "rec-p1-2",
    subjectId: eq.subjectId,
    status: "Mượn",
    createdAt: new Date().toISOString(),
    teacherName: "Cô Lan",
    className: "9A",
    borrowDate: todayStr,
    returnDate: todayStr,
    items: [{ equipmentId: eq.id, quantity: 1 }],
  });
  const lateApprove = await decideDisposal(exactReq.value.id, true, "QD-01/2026", "", admin);
  assert.equal(lateApprove.status, 409, `expected decideDisposal to reject with 409 after new borrow, got ${JSON.stringify(lateApprove)}`);
  // Reject proposal so reserved stock is released, then test direct createDisposal at exact new available limit (availGood - 1)
  const rej = await decideDisposal(exactReq.value.id, false, "", "Đang có lịch mượn", admin);
  assert(!rej.error, "expected reject disposal OK");
  const exactDirect = await createDisposal(
    { equipmentId: eq.id, quantity: availGood - 1, source: "good", reason: "Thanh lý", date: todayStr },
    admin
  );
  assert(!exactDirect.error && exactDirect.value?.id, `expected createDisposal(exact=${availGood - 1}) OK, got ${JSON.stringify(exactDirect)}`);

  // 6. applyDelta negative underflow throws STOCK_CONFLICT
  let conflictCaught = false;
  try {
    await applyDelta(eq.id, { qtyGood: -(eqAfter.qtyGood + 5) }, { kind: "test" });
  } catch (err) {
    conflictCaught = err?.code === "STOCK_CONFLICT";
  }
  assert(conflictCaught, "expected applyDelta underflow to throw STOCK_CONFLICT");

  console.log("PHASE1_BACKEND_CHECK: PASS", JSON.stringify({
    eqId: eq.id,
    origGood,
    held,
    okQty,
    repaired,
    unrepairable,
    disposalId: compRes.value.disposalId,
    overDispRejected: !!overDisp.error,
    conflictCaught,
  }));
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
