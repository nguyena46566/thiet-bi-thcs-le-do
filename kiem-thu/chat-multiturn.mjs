import assert from "node:assert/strict";
import { routeLessonTurn } from "../backend/chat.js";
import { loadSeedEquipment, setEquipmentCatalog } from "../backend/equipment.js";

setEquipmentCatalog(loadSeedEquipment());
const ask = content => ({ role: "user", content });
const answer = content => ({ role: "assistant", content });
const ctx = { user: { subjects: [] } };
const history = [ask("Ngày 10/01/2030 tôi cần kính hiển vi."), answer("Thầy/cô dạy bài nào?")];
const next = (q, context = ctx) => routeLessonTurn([...history.slice(-10), ask(q)], context);

for (const [q, pattern] of [
  ["Vật lí lớp 7 cần chuẩn bị gì để minh họa từ phổ?", /vl-nam-cham/],
  ["Hóa 6 cần gì để cô cạn dung dịch?", /hh-coc-thuy-tinh/],
  ["Thứ sáu lớp 8 học GDTC, có bộ nào để xếp thế cờ vua không?", /cờ vua/i],
  ["Mĩ thuật 8 thiết kế áp phích bảo vệ môi trường, có thiết bị nào cho bài đó?", /Chưa có thiết bị/],
  ["Tôi cần dụng cụ ôn cầu lông.", /kỹ thuật/],
  ["Hôm nay dạy Toán 6 đo góc cần chuẩn bị gì?", /th-thuoc-do-do-lon/],
]) {
  const result = await next(q);
  assert.match(result, pattern);
  assert.equal(result, await routeLessonTurn([ask(q)], ctx));
  history.push(ask(q), answer(result));
}
assert.equal(await next("Vậy thì cần chuẩn bị gì cho bài đó?"), null);
assert.equal(await next("Cho tôi thêm hai bộ."), null);
assert.equal(await next("Hóa 6 cần gì để cô cạn?", { user: { subjects: ["vat-li"] } }), null);
assert.match(await next("Kính hiển vi có còn trống không?"), /ngày nào/);
assert.equal(await next("Ngày mai bộ đó có còn trống không?"), null);
assert.match(await routeLessonTurn([ask("Tôi cần mô hình."), answer("Ngày 12/02/2030?"), ask("Soạn phiếu cho bộ đó.")], ctx), /ngày nào/);
assert.equal(await routeLessonTurn([ask("Ngày 12/02/2030 tôi cần một bộ."), answer("Bộ thước."), ask("Soạn phiếu cho bộ đó.")], ctx), null);
const conversation = (...questions) => routeLessonTurn(questions.flatMap(q => [ask(q), answer("Đã ghi nhận.")]).slice(0, -1), { user: ctx.user });
const desks = "Cô chia lớp 8 thành bốn bàn để làm thí nghiệm áp suất chất lỏng.";
const code = "Bộ đó trong kho ghi tên gì, mã gì để cô tìm cho nhanh?";
const perDesk = "Mỗi bàn một bộ như vậy thì cô cần tất cả mấy bộ?";
assert.match(await conversation(desks, code, perDesk), /4 bộ/);
assert.match(await conversation(desks, code, perDesk, "Nếu ghép hai bàn dùng chung một bộ thì giảm được bao nhiêu bộ so với lúc nãy?"), /giảm 2 bộ/);
assert.match(await conversation("Cô có 36 em, cứ 6 em một nhóm. Mỗi nhóm dùng một bộ như trên thì cần mang lên lớp bao nhiêu bộ?"), /6 bộ/);
assert.match(await conversation("Nếu cho 5 đôi tập cùng lúc, mỗi bạn cầm một vợt, cô phải có mấy chiếc?"), /10 (chiếc )?vợt/);
const date = "Ngày 12/01/2030 tôi cần bộ thí nghiệm áp suất.";
assert.equal(await conversation(date, "Tiết 3 nhé.", "Hai bộ.", "Kiểm tra lịch cho bộ đó."), null);
assert.match(await conversation(date, "Chuyển sang cầu lông lớp 7.", "Kiểm tra lịch cho bộ đó."), /ngày nào/);
console.log("PASS chat-multiturn");
