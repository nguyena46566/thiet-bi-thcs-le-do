import fs from "node:fs";
import assert from "node:assert/strict";
process.env.DATABASE_URL = "";
const {runTool} = await import("../backend/chatTools.js");
const {loadSeedEquipment,setEquipmentCatalog} = await import("../backend/equipment.js");
setEquipmentCatalog(loadSeedEquipment());
const read = path => JSON.parse(fs.readFileSync(new URL(path,import.meta.url),"utf8"));
const lessons = read("../backend/catalog/lessons.json");
const results = [];
for (const [id,j,topic] of read("./lesson-cases.json")) {
  const {subjectId,grade,equipmentIds} = lessons.find(l => l.id === id);
  const user = {name:"GV mẫu",subjects:[subjectId]};
  const r = await runTool("suggest_for_lesson",{topic,subjectId,grade},{user});
  const actual = r.lesson?.id ?? null;
  const ids = r.equipment.map(e=>e.id).sort();
  const gold = [...new Set(equipmentIds)].sort();
  results.push({j,topic,subjectId,grade,expected:j===6?null:id,actual,ids,gold:j===6?null:gold,
    hit:j===6?!actual:actual===id,exact:j===6?null:JSON.stringify(ids)===JSON.stringify(gold)});
}
if (process.argv[2]) fs.writeFileSync(process.argv[2],JSON.stringify(results,null,2));
for (const [j,min] of [55,55,55,55,19,24,18,16,24].entries()) {
  const rows=results.filter(r=>r.j===j);
  const correct=rows.filter(r=>r.hit).length;
  console.log(j,correct,rows.length,rows.filter(r=>r.exact).length);
  assert.equal(rows.length, min);
  assert.ok(correct >= min, "Regression in group " + j);
  for (const row of rows) {
    if (j !== 6 && row.hit) assert.ok(row.exact, row.topic);
    if (!row.hit) assert.equal(row.actual, null, row.topic);
  }
}
const denied = await runTool("suggest_for_lesson",{topic:lessons[0].title,subjectId:lessons[0].subjectId,grade:6},{user:{subjects:["toan"]}});
assert.ok(denied.error);

// Chủ đề rút gọn không đủ căn cứ, câu gốc còn giữ đặc trưng thể loại.
const literature = {subjectId:"ngu-van-gdcd", grade:6, topic:"tìm truyện"};
const context = {user:{subjects:[literature.subjectId]},
  question:"Ngữ văn 6. Tìm truyện về con vật cư xử như con người. Chỉ gợi ý tên bài và mã thiết bị, không lập phiếu."};
const ask = (input, ctx) => runTool("suggest_for_lesson",input,ctx);
assert.equal((await ask(literature,{user:context.user})).lesson,null);
assert.equal((await ask(literature,context)).lesson.id,"ngu-van-gdcd-6-mau");
assert.equal((await ask({...literature,grade:9},context)).lesson,null);
assert.ok((await ask(literature,{...context,user:{subjects:["toan"]}})).error);

const {lessonReply} = await import("../backend/chat.js");
for (const [subject,question] of [["sinh-hoc","Sinh học 8. Lớp nghiên cứu cách tai tiếp thu âm thanh."],
  ["toan-hoc","Toán 9. Cần vật mẫu để minh họa khối tròn xoay."],
  ["ngu-van-gdcd","Ngữ văn 6. Tìm truyện về con vật cư xử như con người."]]) {
  const q = question+" Chỉ gợi ý tên bài và mã thiết bị, không lập phiếu.";
  const output = await lessonReply({user:{subjects:[subject]},question:q});
  const expected = results.find(r=>r.j===7 && question.includes(r.topic));
  assert.ok(output.includes(lessons.find(l=>l.id===expected.expected).title));
  for (const id of expected.gold) assert.ok(output.includes("("+id+")"));
  assert.equal(await lessonReply({user:{subjects:["hoa-hoc"]},question:q}),null);
  assert.equal(await lessonReply({user:{subjects:[subject]},question:q+" Còn trống không?"}),null);
}

// GV-002: phân biệt “độ lúc” và “đo lực”, không đoán khi đề cập hai bài.
const physics6 = async topic => runTool("suggest_for_lesson",
  {subjectId:"vat-li",grade:6,topic},{user:{subjects:["vat-li"]}});
const wax = await physics6("Làm thí nghiệm theo dõi nhiệt độ lúc sáp nến nóng chảy thì mượn gì?");
assert.equal(wax.lesson?.id,"vl6-do-nhiet-do");
assert.deepEqual(wax.equipment.map(e=>e.id),["vl-nhiet-ke"]);
assert.equal((await physics6("Đo lực bằng lực kế")).lesson?.id,"vl6-do-luc-khoi-luong");
assert.equal((await physics6("Đo lực và theo dõi nóng chảy")).lesson,null);
assert.equal((await physics6("do luc va theo doi nong chay")).lesson,null);

// Hỏi bằng từ đồng nghĩa, thiếu môn/khối, kiểm soát quyền và ý định khác.
const askLesson = (question, subjects = []) => lessonReply({ question, user: { subjects } });
for (const [question, pattern] of [
  ["Lớp 6 cần chuẩn bị gì để xem đá đang tan?", /vl-nhiet-ke/],
  ["Hóa 6 cần gì khi thu hồi muối?", /hh-coc-thuy-tinh/],
  ["Lý 7 cần dụng cụ quan sát đường sức của nam châm.", /vl-nam-cham/],
  ["Cần gì khi so sánh pH hai dung dịch?", /hh-bo-ph/],
  ["Lớp 8 cần gì để chỉ các buồng tim?", /sh-mo-hinh-tim/],
  ["Cần chuẩn bị gì để in gân lá lên vở?", /Chưa có thiết bị/],
  ["Cần chuẩn bị gì cho buổi cầu lông?", /khối lớp và kỹ thuật/],
  ["Lớp 8 luyện nghe tiếng Anh nên dùng gì?", /chủ đề/],
  ["Cần dụng cụ xem tế bào.", /loại tế bào/],
]) assert.match(await askLesson(question), pattern);
assert.equal(await askLesson("Cần gì khi thu hồi muối?", ["vat-li"]), null);
for (const question of [
  "Lớp 10 cần gì để đo pH?", "Lớp 6 và lớp 7 cần gì để đo góc?",
  "Hóa 6 cần chuẩn bị gì để cô cạn? Soạn phiếu giúp tôi.",
  "Lý 7 cần gì để xem từ trường? Còn trống ngày mai không?",
  "Hóa 8 và Toán 8 cần chuẩn bị gì để đo pH?",
]) assert.equal(await askLesson(question), null);
