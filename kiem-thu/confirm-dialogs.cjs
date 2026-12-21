// Chạy từ thư mục dự án sau khi build, cần Playwright và Chromium.
// Chặn toàn bộ lưu lượng ngoài trang thử, không ghi vào kho của trường.
const { chromium } = require("playwright")
const fs = require("fs"),
  assert = require("assert")
;(async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(4000)
    const errs = []
    page.on("pageerror", (e) => errs.push(e.message))
    const writes = []
    const reviewer = {
      id: "demo",
      name: "Quản lý thử nghiệm",
      isAdmin: true,
      isEquipment: true,
      isPrincipal: true,
      roles: ["equipment", "principal"],
      consentAt: "2026-01-01",
    }
    await page.route("**/*", (r) => {
      const u = new URL(r.request().url()),
        path = u.pathname
      if (u.hostname !== "school.test") return r.abort()
      if (!path.startsWith("/api/"))
        return r.fulfill({
          path: "dist" + (path === "/" ? "/index.html" : path),
        })
      let json = []
      if (r.request().method() !== "GET") {
        writes.push([path, r.request().postData(), r.request().method()])
        return r.fulfill({ json: { updated: 1 } })
      }
      if (path === "/api/plans")
        json = {
          plans: [
            {
              id: "p",
              title: "Kế hoạch mẫu",
              status: "Chờ duyệt",
              tasks: [],
              sections: {},
            },
          ],
          canDecide: true,
        }
      if (path === "/api/decisions")
        json = [{ id: "d", date: "2026-01-01", members: [], type: "Test" }]
      if (path === "/api/me/capabilities") json = { canDecide: true }
      if (path === "/api/points")
        json = {
          teachers: [{ userId: "t", teacherName: "Test", locked: true }],
          rules: { lockBelow: 50 },
        }
      if (path === "/api/minlist")
        json = {
          subjects: ["Toán"],
          settings: { teachers: {}, classes: {} },
          items: [
            {
              id: "x",
              mon: "Toán",
              name: "Test",
              grades: [],
              linkedEquipmentIds: [],
              status: "Thiếu",
            },
          ],
        }
      if (path === "/api/auth/me") json = { user: reviewer }
      return r.fulfill({ json })
    })

    const click = (name, scope = page) =>
      scope
        .getByRole("button", { name, exact: true })
        .first()
        .click({ timeout: 2000 })
    const dialog = page.getByRole("dialog")
    for (const [tab, button, confirm, path] of [
      ["quyet-dinh", "Xóa", "Xóa", "/api/decisions/d"],
      ["ke-hoach", "Xóa", "Xóa", "/api/plans/p"],
      ["ke-hoach", "Trả lại", "Xác nhận", "/api/plans/p/decide"],
      ["ke-hoach", "Duyệt", "Xác nhận", "/api/plans/p/decide"],
      ["thi-dua", "Mở khóa", "Xác nhận", "/api/points/unlock"],
      [
        "toi-thieu",
        "Không áp dụng (cả môn)",
        "Xác nhận",
        "/api/minlist/bulk",
      ],
    ]) {
      console.log(tab, button)
      await page.goto(
        "http://school.test/?case=" + writes.length + "#admin/" + tab,
      )
      if (tab === "ke-hoach" && button !== "Xóa") await click("Mở")
      const num = writes.length
      await click(button)
      await click("Hủy", dialog)
      await dialog.waitFor({ state: "hidden" })
      assert.equal(writes.length, num)
      await click(button)
      if (button === "Trả lại") {
        await click(confirm, dialog)
        assert.equal(writes.length, num)
        await dialog.locator("input").fill("Cần bổ sung")
      }
      await click(confirm, dialog)
      await dialog.waitFor({ state: "hidden" })
      assert.equal(writes.length, num + 1)
      assert.equal(writes[num][0], path)
      assert.equal(writes[num][2], button === "Xóa" ? "DELETE" : "POST")
      if (button === "Trả lại")
        assert.deepEqual(JSON.parse(writes[num][1]), {
          approve: false,
          note: "Cần bổ sung",
        })
      if (button === "Duyệt")
        assert.equal(JSON.parse(writes[num][1]).approve, true)
      assert.deepEqual(errs, [])
    }
  } finally {
    await browser.close()
  }
})()
