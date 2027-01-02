import assert from "node:assert/strict"
import { matchesPersonalStatus } from "../src/recordFilters.ts"

const now = new Date("2027-01-01T17:30:00Z")
const matches = (record, status) => matchesPersonalStatus(record, status, now)
assert.equal(matches({ status: "Mượn", returnDate: "02/01/2027" }, "due_soon"), true)
assert.equal(matches({ status: "Mượn", returnDate: "05/01/2027" }, "due_soon"), true)
assert.equal(matches({ status: "Mượn", returnDate: "06/01/2027" }, "due_soon"), false)
assert.equal(matches({ status: "Mượn", returnDate: "01/01/2027" }, "due_soon"), false)
assert.equal(matches({ status: "Trả", returnDate: "02/01/2027" }, "due_soon"), false)
assert.equal(matches({ status: "Trả", returnedAt: "2026-12-31T18:00:00Z" }, "returned_month"), true)
assert.equal(matches({ status: "Trả", returnedAt: "2026-12-31T16:00:00Z" }, "returned_month"), false)
assert.equal(matches({ status: "Trả", returnDate: "12/01/2027" }, "returned_month"), true)
assert.equal(matches({ status: "Chờ duyệt" }, "Chờ duyệt"), true)
assert.equal(matches({ status: "Mượn" }, ""), true)
console.log("PASS personal-filters")
