/**
 * Smoke-test PostgreSQL transaction & advisory lock cho W1-EXCEL (TASK-005 / ISS-002).
 *
 * Cách chạy an toàn (CHỈ dùng DB test/staging, TUYỆT ĐỐI KHÔNG dùng DB production):
 *   SMOKE_TEST_DB_URL="postgresql://user:pass@host:5432/test_db" \
 *     node backend/tools/smoke-test-pg-tx.mjs --confirm
 *
 * PowerShell:
 *   $env:SMOKE_TEST_DB_URL="postgresql://user:pass@host:5432/test_db"
 *   node backend/tools/smoke-test-pg-tx.mjs --confirm
 */
import assert from "node:assert/strict";

const smokeUrl = (process.env.SMOKE_TEST_DB_URL || "").trim();
const hasConfirm = process.argv.includes("--confirm");

if (!smokeUrl || !hasConfirm) {
  console.error(
    "[TU CHOI CHAY] Thieu SMOKE_TEST_DB_URL hoac co --confirm.\n" +
      "Su dung: SMOKE_TEST_DB_URL=\"postgresql://...\" node backend/tools/smoke-test-pg-tx.mjs --confirm\n" +
      "Canh bao: Chi tro vao DB test/staging, khong dung DB production."
  );
  process.exit(1);
}

if (!/^postgres(ql)?:\/\//i.test(smokeUrl)) {
  console.error("[TU CHOI CHAY] SMOKE_TEST_DB_URL phai bat dau bang postgres:// hoac postgresql://");
  process.exit(1);
}

// Ghi de DATABASE_URL truoc khi dynamic import de tranh cham nham DB production trong env.
process.env.DATABASE_URL = smokeUrl;

const { default: db } = await import("../database.js");

if (db.kind !== "postgres") {
  console.error(`[FAIL] Ky vong driver kind="postgres", nhan duoc "${db.kind}".`);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const commitId = `__smoke_pg_tx_commit_${runId}`;
const rollbackId = `__smoke_pg_tx_rollback_${runId}`;
const lockKey = `smoke_lock_${runId}`;
const results = [];

async function runCase(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`[PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
    console.error(`[FAIL] ${name}: ${err?.message || err}`);
  }
}

await db.init();
const minlist = db.collection("minlist");

try {
  // 1) Commit transaction thanh cong + don sach ban ghi test.
  await runCase("1. Commit transaction + cleanup", async () => {
    const marker = `smoke-commit-${runId}`;
    await db.withTransaction(["minlist"], async (txDb) => {
      await txDb.collection("minlist").insert({
        id: commitId,
        mon: "__smoke__",
        name: marker,
        createdAt: new Date().toISOString(),
      });
    });

    const saved = await minlist.get(commitId);
    assert.ok(saved && saved.name === marker, "Khong doc lai duoc ban ghi sau COMMIT");

    await minlist.remove(commitId);
    const afterRemove = await minlist.get(commitId);
    assert.equal(afterRemove, null, "Ban ghi test chua duoc xoa sach");
  });

  // 2) Rollback toan bo khi nem loi giua chung.
  await runCase("2. Rollback on mid-transaction error", async () => {
    const sentinel = "INTENTIONAL_ROLLBACK_TEST";
    let caught = null;
    try {
      await db.withTransaction(["minlist"], async (txDb) => {
        const txCol = txDb.collection("minlist");
        await txCol.insert({
          id: rollbackId,
          mon: "__smoke__",
          name: `smoke-rollback-${runId}`,
          createdAt: new Date().toISOString(),
        });
        const inside = await txCol.get(rollbackId);
        assert.ok(inside, "Khong thay ban ghi ben trong transaction truoc khi nem loi");
        throw new Error(sentinel);
      });
    } catch (err) {
      caught = err;
    }

    assert.ok(caught && caught.message === sentinel, "Khong bat duoc loi rollback chu dich");
    const afterRollback = await minlist.get(rollbackId);
    assert.equal(afterRollback, null, "Ban ghi van ton tai sau ROLLBACK");
  });

  // 3) pg_advisory_xact_lock tuan tu hoa 2 transaction dong thoi.
  await runCase("3. pg_advisory_xact_lock serialization", async () => {
    let t1End = 0;
    let t2Acquired = 0;

    const tx1 = db.withTransaction(["minlist"], async (txDb) => {
      await txDb.advisoryLock(lockKey);
      await sleep(250);
      t1End = Date.now();
    });

    await sleep(40);

    const tx2 = db.withTransaction(["minlist"], async (txDb) => {
      await txDb.advisoryLock(lockKey);
      t2Acquired = Date.now();
    });

    await Promise.all([tx1, tx2]);
    assert.ok(t1End > 0 && t2Acquired > 0, "Thieu moc thoi gian kiem chung lock");
    assert.ok(
      t2Acquired >= t1End,
      `tx2 lay lock truoc khi tx1 ket thuc (t2Acquired=${t2Acquired} < t1End=${t1End})`
    );
  });
} finally {
  for (const id of [commitId, rollbackId]) {
    try {
      const existing = await minlist.get(id);
      if (existing) await minlist.remove(id);
    } catch {
      // Bo qua loi don dep neu ban ghi da rollback hoac mat ket noi.
    }
  }
  await db.pool?.end();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nKet qua: ${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length === 0 ? 0 : 1);
