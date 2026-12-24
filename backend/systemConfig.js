import db from "./database.js";

export const getSystemConfig = () => db.collection("settings").get("systemConfig");

export function validSchoolYear(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{4}$/.test(value)) return false;
  const [start, end] = value.split("-").map(Number);
  return start >= 1900 && end === start + 1;
}
