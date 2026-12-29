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
console.log("PASS chat-multiturn");
