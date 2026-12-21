// Kiểm thử tự động với dữ liệu thiết bị thật trong thư mục tạm cô lập (không đụng DB thật)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const root = path.resolve("backend");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "real-eq-check-"));
const load = (name) => import(pathToFileURL(path.join(tmp, name + ".js")));

try {
  for (const f of fs.readdirSync(root).filter((x) => x.endsWith(".js") || ["catalog", "package.json", "node_modules"].includes(x))) {
    fs.cpSync(path.join(root, f), path.join(tmp, f), { recursive: true });
  }
  // Nạp bản sao dữ liệu thật từ backend/data (nếu có) vào thư mục tạm để kiểm thử trên dữ liệu thật
  const realData = path.join(root, "data");
  if (fs.existsSync(realData)) {
    fs.cpSync(realData, path.join(tmp, "data"), { recursive: true });
  }

  // 1. Xác nhận các file Thư viện đã bị xóa sạch
  assert.equal(fs.existsSync(path.join(root, "library.js")), false, "library.js phải bị xóa");
  assert.equal(fs.existsSync(path.join(root, "circulation.js")), false, "circulation.js phải bị xóa");
  assert.equal(fs.existsSync(path.join(root, "catalog", "books.json")), false, "books.json phải bị xóa");

  const { initInventory } = await load("inventory");
  // Gọi initInventory() thật trên bản sao DB để kiểm tra migration thiết bị dùng chung & giữ nguyên metadata
  await initInventory();

  const { searchEquipment, analyzeShortages, listEquipment } = await load("equipment");
  const { runTool, SUBJECTS } = await load("chatTools");

  // 2. Xác nhận phân tách 2 nhóm Thiết bị dạy học (12 môn) & Thiết bị dùng chung
  const teachingSubs = SUBJECTS.filter((s) => s.category === "teaching");
  const sharedSubs = SUBJECTS.filter((s) => s.category === "shared");
  assert.equal(teachingSubs.length, 12, "Phải có đủ 12 môn dạy học");
  assert.equal(sharedSubs.length, 1, "Phải có 1 nhóm Thiết bị dùng chung");

  const allEq = listEquipment();
  const sharedEq = allEq.filter((e) => (e.category || (e.subjectId === "dung-chung" ? "shared" : "teaching")) === "shared");
  const teachingEq = allEq.filter((e) => (e.category || (e.subjectId === "dung-chung" ? "shared" : "teaching")) === "teaching");
  assert(sharedEq.length >= 10, `Phải có >= 10 thiết bị dùng chung, hiện có ${sharedEq.length}`);
  assert(teachingEq.length >= 50, `Phải có >= 50 thiết bị dạy học, hiện có ${teachingEq.length}`);

  // 3. Kiểm tra AI tìm bàn ghế & đề xuất bổ sung theo số lớp thật
  const foundDesks = searchEquipment({ query: "bàn ghế", category: "shared" });
  assert(foundDesks.some((e) => e.id === "dc-ban-ghe-hs"), "AI phải tìm thấy bộ bàn ghế học sinh");

  const short20 = analyzeShortages({ category: "shared", classCount: 20 });
  const desk20 = short20.items.find((x) => x.id === "dc-ban-ghe-hs");
  const expected20 = short20.seating ? Math.max(0, short20.seating.desks - desk20.qtyGood) : 40;
  assert(desk20 && desk20.needed === expected20, `Với 20 lớp phải thiếu ${expected20}, thực tế: ${desk20?.needed}`);

  const aiToolRes = await runTool("suggest_shortages", { category: "shared", classCount: 22 }, {});
  const desk22 = aiToolRes.items.find((x) => x.id === "dc-ban-ghe-hs");
  assert(desk22 && desk22.needed > 0, `Với 22 lớp phải phát hiện thiếu bàn ghế, thực tế: ${desk22?.needed}`);

  console.log(`PASS_REAL_EQUIPMENT_TEST: total=${allEq.length} (teaching=${teachingEq.length}, shared=${sharedEq.length}), shortage20=${short20.totalShortageTypes} types / ${short20.totalUnitsNeeded} units, desk20=+${desk20.needed}, desk22=+${desk22.needed}`);
} finally {
  if (path.dirname(tmp) === path.resolve(os.tmpdir()) && path.basename(tmp).startsWith("real-eq-check-")) {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
