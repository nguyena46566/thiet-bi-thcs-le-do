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
