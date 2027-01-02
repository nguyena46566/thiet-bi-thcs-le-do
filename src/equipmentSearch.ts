import type { Equipment } from "./api"

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase()

export function matchesEquipment(e: Equipment, query: string, subjectName = "") {
  const words = normalize(query.trim()).split(/\s+/).filter(Boolean)
  const text = normalize([
    e.name, e.id, e.location, e.topic, subjectName, ...(e.keywords || []),
    ...(e.assets || []).flatMap(a => [a.id, a.serialNo, a.location]),
    ...(e.lots || []).map(l => l.code),
  ].filter(Boolean).join(" "))
  return words.every(word => text.includes(word))
}
