from common import *
import subprocess, os
print("== S12. Chế độ CHẠY THẬT: tắt tài khoản thử nghiệm, dùng tài khoản thật ==")
def restart(*env, reset=False):
    e = {**os.environ}
    if not reset: e["NORESET"] = "1"
    subprocess.run(["/home/claude/w/start.sh", *env], env=e, capture_output=True)
PW = "MatKhau@2026"
# ---- giai đoạn chuẩn bị (còn bật thử nghiệm): quản trị tạo một quản trị THẬT
restart("TEST_ACCOUNTS=1", "BACKUP_KEY=khoa-that", reset=True)
q0 = login("quantri"); c, u = q0.call("POST", "/api/users", {"username": "qt.that", "name": "Quản trị thật", "password": PW, "roles": ["sysadmin"]})
chk("Tạo tài khoản quản trị thật", c in (200, 201), u if c not in (200, 201) else "")
# ---- CHẠY THẬT: tắt TEST_ACCOUNTS, khởi động lại (không xóa dữ liệu)
restart("BACKUP_KEY=khoa-that")
opt = C().call("GET", "/api/auth/options")[1]
chk("Trang đăng nhập không còn tài khoản thử nghiệm, không lộ mật khẩu thử", opt["testAccounts"] == [] and opt.get("demoAccounts", []) == [] and not opt.get("testPassword"), {k: opt.get(k) for k in ("testAccounts", "testPassword")})
chk("Tài khoản thử nghiệm bị chặn hoàn toàn (kể cả đúng mật khẩu)", all(login(x).status in (401, 403) for x in ("quantri", "nhanvientb", "giaovien", "hieutruong")))
qt = login("qt.that", PW); chk("Quản trị thật đăng nhập được, vào trang quản trị", qt.status == 200 and qt.me["landing"] == "quan-tri" and qt.me["user"]["test"] is False, qt.me if qt.status != 200 else "")
# ---- quản trị tạo tài khoản từng vai trò; mỗi người đăng nhập được
ACC = [("nv.that", "Nhân viên thiết bị thật", ["equipment"], ""), ("tv.that", "Thủ thư thật", ["librarian"], ""), ("bgh.that", "Hiệu trưởng thật", ["principal"], ""), ("tt.that", "Tổ trưởng thật", ["head", "teacher"], "Tổ Khoa học tự nhiên"), ("gv.that", "Giáo viên thật", ["teacher"], "")]
made = [qt.call("POST", "/api/users", {"username": a, "name": n, "password": PW, "roles": r, "group": g})[0] for a, n, r, g in ACC]
chk("Quản trị tạo 5 tài khoản theo vai trò", all(x in (200, 201) for x in made), made)
S = {a: login(a, PW) for a, *_ in ACC}
chk("Cả 5 tài khoản thật đăng nhập được ở chế độ chạy thật (không bị coi là tài khoản thử)", all(s.status == 200 for s in S.values()), {a: s.status for a, s in S.items()})
chk("Mỗi người vào đúng trang riêng", [S[a].me["landing"] for a, *_ in ACC] == ["nv-thiet-bi", "thu-thu", "bgh", "to-truong", ""], [S[a].me.get("landing") for a, *_ in ACC])
nv, tv, bgh, tt, gv = (S[a] for a, *_ in ACC)
c, r = C().call("POST", "/api/auth/register", {"username": "gv.moi", "name": "Cô Tự Đăng Ký", "password": PW}); chk("Giáo viên tự đăng ký → chờ duyệt; quản trị duyệt → đăng nhập được", c in (200, 201) and login("gv.moi", PW).status == 403 and qt.call("POST", "/api/users/pw-gv.moi/approve", {"roles": ["teacher"]})[0] == 200 and login("gv.moi", PW).status == 200)
# ---- trang trạng thái phản ánh đúng
st = {x["label"]: x["ok"] for x in qt.call("GET", "/api/admin/status")[1]["checks"]}
chk("Trạng thái: đã tắt thử nghiệm ✓, có BACKUP_KEY ✓, có Ban giám hiệu ✓, PostgreSQL ✓", st["Đã tắt tài khoản thử nghiệm (TEST_ACCOUNTS)"] and st["BACKUP_KEY để mã hóa bản sao lưu"] and st["Có tài khoản Ban giám hiệu"] and st["Cơ sở dữ liệu PostgreSQL (dữ liệu không mất khi cập nhật)"], st)
chk("Trạng thái: mới 1 quản trị thật nên còn báo thiếu quản trị thứ hai", st["Có ít nhất 2 quản trị hệ thống thật"] is False)
qt.call("POST", "/api/users", {"username": "qt.hai", "name": "Quản trị thứ hai", "password": PW, "roles": ["sysadmin"]})
chk("Thêm quản trị thứ hai → mục kiểm tra đạt", {x["label"]: x["ok"] for x in qt.call("GET", "/api/admin/status")[1]["checks"]}["Có ít nhất 2 quản trị hệ thống thật"] is True)
# ---- luồng thiết bị đầy đủ bằng tài khoản thật
E = [e for e in inv(nv).values() if e["subjectId"] == "vat-li" and e["qtyGood"] >= 3 and e["kind"] == "Thiết bị"][0]; d = vn(wd(3))
c, rec = gv.call("POST", "/api/records", {"subjectId": "vat-li", "subjectName": "Vật lí", "teacherName": "Giáo viên thật", "className": "8A1", "periods": ["S1"], "borrowDate": d, "returnDate": d, "equipment": E["name"], "items": [{"equipmentId": E["id"], "quantity": 2}]})
chk("Giáo viên thật gửi phiếu mượn", c == 201 and rec["status"] == "Chờ duyệt")
chk("Nhân viên thật thấy việc trên trang riêng và duyệt", [x["id"] for x in nv.call("GET", "/api/staff/overview")[1]["pending"]] == [rec["id"]] and nv.call("PATCH", f"/api/records/{rec['id']}/status", {"status": "Mượn"})[0] == 200)
c, x = nv.call("PATCH", f"/api/records/{rec['id']}/status", {"status": "Trả", "returnReport": {"items": [{"equipmentId": E["id"], "damaged": 1, "lost": 1}]}}); chk("Nhận trả: 1 hỏng, 1 mất", c == 200)
lr = [x for x in nv.call("GET", "/api/loss-reports")[1]["reports"] if x["status"] == "Chờ xác nhận"]; chk("Báo mất chờ Hiệu trưởng thật xác nhận (nhân viên không tự xác nhận)", len(lr) == 1 and nv.call("POST", f"/api/loss-reports/{lr[0]['id']}/confirm", {})[0] == 403 and bgh.call("POST", f"/api/loss-reports/{lr[0]['id']}/confirm", {"note": "Đã xác minh"})[0] == 200)
chk("Điểm thi đua giáo viên thật bị trừ: hỏng 5 + mất 10 = còn 85", gv.call("GET", "/api/points/me")[1]["score"] == 85, gv.call("GET", "/api/points/me")[1].get("score"))
c, dsp = nv.call("POST", "/api/disposals", {"equipmentId": E["id"], "quantity": 1, "source": "broken", "reason": "Hư hỏng không sửa được", "date": vn(datetime.date.today())}); chk("Thanh lý: nhân viên lập đề nghị, Hiệu trưởng duyệt kèm số quyết định", c == 201 and dsp["status"] == "Chờ duyệt" and bgh.call("POST", f"/api/disposals/{dsp['id']}/decide", {"approve": True, "decisionNo": "01/QĐ"})[0] == 200)
c, pr = gv.call("POST", "/api/proposals", {"purpose": "Bổ sung", "items": [{"name": "Bộ thí nghiệm", "subjectId": "vat-li", "quantity": 2, "estPrice": 500000}]}); chk("Đề xuất mua sắm: giáo viên gửi, tổ trưởng cho ý kiến, Hiệu trưởng duyệt", c == 201 and tt.call("POST", f"/api/proposals/{pr['id']}/review", {"opinion": "Đồng ý"})[0] == 200 and bgh.call("POST", f"/api/proposals/{pr['id']}/decide", {"approve": True})[0] == 200)
# ---- thư viện bằng tài khoản thật
c, rc = tv.call("POST", "/api/library/receipts", {"invoiceNo": "HD-THAT-1", "supplier": "Nhà sách", "lines": [{"title": "Sách thật", "kind": "STN", "invoiceQty": 3, "price": 30000}]}); tv.call("POST", f"/api/library/receipts/{rc['id']}/receive", {"lines": [{"id": rc["lines"][0]["id"], "receivedQty": 3}]})
tv.call("POST", "/api/library/readers", {"readers": [{"name": "Học sinh thật", "type": "Học sinh", "className": "7A1", "guardianConsent": True}]}); c, fu = tv.call("POST", "/api/library/readers/from-users")
names = {x["name"] for x in tv.call("GET", "/api/library/readers")[1]}
chk("Thẻ bạn đọc: thêm giáo viên, nhân viên THẬT từ tài khoản (không có tài khoản thử nghiệm)", "Giáo viên thật" in names and not any("thử nghiệm" in n for n in names), sorted(names)[:6])
rid = [x["id"] for x in tv.call("GET", "/api/library/readers")[1] if x["name"] == "Học sinh thật"][0]
c, ln = tv.call("POST", "/api/library/loans", {"readerId": rid, "codes": ["STN-00001"]}); chk("Cho mượn và nhận trả sách", c == 201 and tv.call("POST", "/api/library/returns", {"code": "STN-00001"})[0] == 200)
chk("Khách vãng lai tự đăng ký; thủ thư thấy trong sổ khách", C().call("POST", "/api/guests/self", {"name": "Phụ huynh thật", "kind": "Phụ huynh học sinh", "purpose": "Làm việc với nhà trường", "consent": True})[0] == 201 and len(tv.call("GET", "/api/guests")[1]["guests"]) == 1)
# ---- các dịch vụ ngoài CHƯA cấu hình không làm sập web
c, x = gv.call("POST", "/api/chat", {"messages": [{"role": "user", "content": "Còn bao nhiêu ống nghiệm?"}]}); chk("Chưa có khóa Gemini: trợ lý trả lời báo chưa cấu hình, không lỗi máy chủ (không phải 500)", c != 500, (c, str(x)[:100]))
c, b, h = C().call("GET", "/api/auth/google", raw=True); chk("Chưa cấu hình Google: nút đăng nhập Google không làm sập (không phải 500)", c != 500, c)
chk("Chưa cấu hình email: nhắc hạn trả vẫn chạy được (không 500)", C().call("POST", "/api/cron/reminders", h={"x-cron-secret": "testsecret"})[0] == 200)
# ---- sao lưu, dữ liệu mẫu ở chế độ thật
c, bk, h = qt.call("GET", "/api/admin/backup", raw=True); chk("Sao lưu tải về đã mã hóa", c == 200 and bk[:4] == b"TBK1")
c, dm = qt.call("POST", "/api/admin/demo-data", {}); chk("Dữ liệu mẫu ở chế độ thật: tự dùng mật khẩu ngẫu nhiên, không có nút đăng nhập nhanh", c == 201 and dm["commonPassword"] is None and len(dm["passwords"]) == 16 and C().call("GET", "/api/auth/options")[1].get("demoAccounts", []) == [], dm.get("commonPassword"))
chk("Tài khoản mẫu đăng nhập được bằng mật khẩu được cấp; mật khẩu thử nghiệm cũ không dùng được", login("tb.mau", dm["passwords"]["tb.mau"]).status == 200 and login("tb.mau", "Test@2026").status in (401, 403))
c, x = qt.call("DELETE", "/api/admin/demo-data"); chk("Xóa dữ liệu mẫu: dữ liệu thật còn nguyên (phiếu mượn, sách, tài khoản thật)", c == 200 and any(r["id"] == rec["id"] for r in nv.call("GET", "/api/records")[1]) and len(tv.call("GET", "/api/library/copies")[1]) == 3 and login("gv.that", PW).status == 200)
# ---- khởi động lại (như khi Render deploy bản mới): không mất dữ liệu, không bị đăng xuất
n_rec = len(nv.call("GET", "/api/records")[1]); restart("BACKUP_KEY=khoa-that")
me2 = gv.call("GET", "/api/auth/me")[1].get("user") or {}; chk("Sau khi khởi động lại: người dùng KHÔNG bị đăng xuất (phiên lưu trong cơ sở dữ liệu)", me2.get("id") == "pw-gv.that" and me2.get("name") == "Giáo viên thật", me2.get("id"))
chk("Sau khi khởi động lại: dữ liệu còn nguyên", len(nv.call("GET", "/api/records")[1]) == n_rec and inv(nv)[E["id"]]["qtyLost"] == 1)
ck = C().call("POST", "/api/auth/login", {"username": "gv.that", "password": PW}, raw=True)[2].get("Set-Cookie", "")
chk("Cookie phiên: HttpOnly, Secure, SameSite=Lax", "HttpOnly" in ck and "Secure" in ck and "SameSite=Lax" in ck, ck[:80])
done()
