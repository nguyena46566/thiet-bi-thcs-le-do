# Hướng dẫn cập nhật bản tối ưu

## Bước 1 — Đổi toàn bộ khóa bí mật (bắt buộc)

File `.env` thật đã từng được đẩy lên GitHub (commit `59c6a80` và `8fde3f3`). Xóa file ở commit sau không xóa được lịch sử, nên cần coi như các khóa sau đã lộ và đổi hết:

1. **Google Client Secret**: Google Cloud Console > APIs & Services > Credentials > chọn OAuth client > *Reset secret*.
2. **Mật khẩu ứng dụng Gmail (SMTP_PASS)**: myaccount.google.com/apppasswords > xóa mật khẩu cũ, tạo mật khẩu mới.
3. **ANTHROPIC_API_KEY**: console.anthropic.com > API Keys > xóa key cũ (web không còn dùng key này).
4. **GEMINI_API_KEY**: nằm trong file .rar đã chia sẻ, nên tạo key mới tại aistudio.google.com/apikey rồi xóa key cũ.
5. **SESSION_SECRET**: Render tự tạo giá trị mới (`generateValue`), không cần làm gì thêm.

## Bước 2 — Tạo cơ sở dữ liệu miễn phí (Supabase)

1. Đăng ký tại supabase.com > *New project* (chọn region Singapore cho gần Việt Nam).
2. Vào *Connect* (hoặc Project Settings > Database) > *Connection string* > chọn **Session pooler**. Render không kết nối được với địa chỉ "Direct connection" vì địa chỉ đó chỉ hỗ trợ IPv6.
3. Copy chuỗi dạng `postgresql://postgres.xxxx:[MẬT-KHẨU]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres` và thay `[MẬT-KHẨU]` bằng mật khẩu database.

Không cần tạo bảng: server tự tạo bảng `records`, `notifications`, `user_sessions` khi chạy lần đầu. Nếu backend còn file `data/records.json` cũ thì dữ liệu trong đó được tự chép sang.

> Lưu ý: gói miễn phí của Supabase tạm dừng project nếu 7 ngày không có truy cập nào. Khi đó chỉ cần vào trang Supabase bấm *Restore*. Gói Postgres miễn phí của Render bị xóa sau 30 ngày, nên không nên dùng.

## Bước 3 — Cập nhật biến môi trường trên Render

Trong Render > service > *Environment*:

- Thêm `DATABASE_URL` = chuỗi kết nối ở bước 2
- Cập nhật `GOOGLE_CLIENT_SECRET`, `SMTP_PASS`, `GEMINI_API_KEY` bằng giá trị mới ở bước 1
- Xóa `ANTHROPIC_API_KEY` nếu còn

## Bước 4 — Đẩy code lên GitHub

Chép các file trong gói này đè vào thư mục dự án (giữ nguyên `.git`), rồi:

```
git add -A
git commit -m "Toi uu: Postgres, bao mat, sua loi"
git push
```

Render sẽ tự deploy lại. Log khởi động đúng sẽ có dòng `Lưu trữ: postgres`.

## Chạy thử trên máy

```
npm install
cd backend && npm install && cp .env.example .env   # rồi điền .env
npm run dev                                          # trong thư mục backend
```

Mở thêm một terminal ở thư mục gốc và chạy `npm run dev`. Nếu để trống `DATABASE_URL`, dữ liệu sẽ lưu vào `backend/data/`.

## Biến môi trường mới (bản v13 – v17)

| Biến | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `BACKUP_KEY` | Nên có | Khóa mã hóa bản sao lưu. Chuỗi dài, ngẫu nhiên; **cất giữ ở nơi an toàn ngoài Render** – mất khóa thì không mở được bản sao lưu. Chưa đặt thì sao lưu tự động bị từ chối. |
| `TEST_ACCOUNTS` | Không | `1` = bật 6 tài khoản thử nghiệm (mật khẩu chung `Test@2026`). **Xóa khi dùng chính thức.** |
| `HIGH_VALUE_VND` | Không | Ngưỡng thiết bị giá trị cao (mặc định 5 000 000). |
| `GUEST_RETENTION_DAYS` | Không | Số ngày giữ thông tin khách vãng lai trước khi ẩn danh (mặc định 365). |

## Sao lưu tự động hằng đêm

1. Trên Render đặt `BACKUP_KEY` (và `CRON_SECRET` nếu chưa có).
2. Trên GitHub > Settings > Secrets and variables > Actions có `APP_URL`, `CRON_SECRET` (dùng chung với nhắc hạn trả).
3. Tệp `.github/workflows/sao-luu.yml` chạy lúc 1 giờ sáng, lưu bản sao lưu đã mã hóa ở tab **Actions > Sao luu du lieu > Artifacts**, giữ 30 ngày. Có thể bấm **Run workflow** để chạy ngay.
4. Mở bản sao lưu ngoài máy chủ: `BACKUP_KEY="..." node backend/tools/giai-ma-sao-luu.mjs tep.tbk > du-lieu.json`.
5. Khôi phục: đăng nhập quản trị hệ thống > **Hệ thống > Sao lưu, trạng thái hệ thống > Khôi phục**.

## Dữ liệu mẫu để trình chiếu (bản v24)

Đăng nhập quản trị hệ thống > **Hệ thống > Sao lưu, trạng thái hệ thống > Dữ liệu mẫu > Tạo dữ liệu mẫu**. Dùng được cả khi đã tắt `TEST_ACCOUNTS` (không cần bật tài khoản thử nghiệm).

- Thiết bị, sách, phòng mẫu có chữ "(mẫu)" hoặc mã riêng (SGK-M0001, BD-M0001...). **Dữ liệu thật không bị thay đổi.**
- Khi tắt `TEST_ACCOUNTS`, mỗi giáo viên mẫu có **mật khẩu ngẫu nhiên**, chỉ hiện một lần lúc tạo (có nút chép; quên thì bấm "Đặt lại mật khẩu tài khoản mẫu").
- Trong lúc bật, các trang quản lý có biểu ngữ vàng cảnh báo số liệu có lẫn dữ liệu mẫu.
- **Xóa dữ liệu mẫu** chỉ xóa phần mẫu và mọi thao tác thử trên phần đó; dữ liệu thật nhập thêm trong lúc bật vẫn giữ nguyên.

## Tính năng mới ở bản v25

- **Báo hỏng thiết bị:** giáo viên quét mã QR thiết bị > "Báo thiết bị hỏng" (số lượng, mô tả). Nhân viên thiết bị xác nhận ở **Bảo trì – sửa chữa > Báo hỏng chờ xử lý** thì thiết bị mới chuyển sang "hỏng" (không cho mượn). Ban giám hiệu chỉ xem.
- **Kiểm kê bằng quét QR:** trong đợt kiểm kê, quét nhãn QR (hoặc gõ mã) vào ô "Quét mã QR thiết bị"; mỗi lần quét đếm thêm 1. Có thể kiểm kê một phần bằng cách chỉ định danh sách thiết bị (`equipmentIds`) khi mở đợt.
- **In lý lịch thiết bị:** Danh mục thiết bị > Lịch sử > "In lý lịch" (thông tin, nhật ký thay đổi, lịch sử mượn, chỗ ký).
- **Tra cứu sách:** dải "Sách mới nhập" (8 đầu sách mới nhất) khi chưa gõ tìm kiếm.

## Tài khoản có sẵn từng vai trò trong dữ liệu mẫu (bản v26)

Bấm **Tạo dữ liệu mẫu** là hệ thống tạo luôn, không cần tự gán quyền: `tb.mau` (nhân viên thiết bị), `tv.mau` (thủ thư), `bgh.mau` (Ban giám hiệu), `tt.mau` (tổ trưởng Khoa học tự nhiên) và 12 giáo viên mẫu (`gv.hong`, `gv.nam`...). Mật khẩu ngẫu nhiên hiện một lần lúc tạo (có nút "Chép tất cả").

Lưu ý: trong lúc có `bgh.mau`, thanh lý, xác nhận mất, mua sắm, điểm thi đua chuyển sang chờ Ban giám hiệu duyệt (đúng như khi dùng thật). **Xóa dữ liệu mẫu** là xóa luôn các tài khoản này.

## Trang riêng của từng người quản lý (bản v27)

Sau khi đăng nhập, mỗi người vào thẳng trang "việc cần làm hôm nay" của mình (mục **Trang của tôi** ở menu trái):

- **Nhân viên thiết bị** (`#nv-thiet-bi`): phiếu chờ duyệt (duyệt, từ chối ngay trên trang), đến hạn và quá hạn trả, báo hỏng của giáo viên, đề xuất đã duyệt chờ mua, cảnh báo hóa chất, việc đang chờ Ban giám hiệu.
- **Nhân viên thư viện** (`#thu-thu`): sách quá hạn, chờ bồi thường, phiếu nhập chờ kiểm đếm, lớp chưa đủ tiết đọc, sách chưa xếp giá, số liệu trong ngày.
- **Quản trị hệ thống** (`#quan-tri`): tài khoản chờ duyệt, yêu cầu dữ liệu cá nhân, cấu hình còn thiếu, đăng nhập lỗi, sao lưu, dữ liệu mẫu.
- **Ban giám hiệu** (`#bgh`) và **tổ trưởng** (`#to-truong`): như các bản trước.

## Dữ liệu mẫu cho Danh mục tối thiểu TT 38 (bản v28)

Khi bấm **Tạo dữ liệu mẫu**, trang **Danh mục tối thiểu (TT 38)** có số liệu thật để xem:
- Điền số giáo viên, số lớp, số phòng còn thiếu cho các môn (**số thật bạn đã nhập giữ nguyên**, chỉ điền chỗ trống).
- Liên kết khoảng 99 dòng với thiết bị mẫu, nên có dòng **Đủ**, dòng **Thiếu**.
- Đánh dấu mẫu: Âm nhạc, Mĩ thuật, 10 dòng đầu Tin học là "trường chưa có"; Hoạt động trải nghiệm là "không áp dụng".

**Xóa dữ liệu mẫu** trả danh mục về đúng như trước (từng dòng, kiểm tra so sánh từng bản ghi). Nếu web đang có dữ liệu mẫu của bản cũ, hãy **Xóa dữ liệu mẫu rồi Tạo lại** để có phần TT 38 này.

## Trước khi chạy thật (bản v29)

- `render.yaml` đã có biến `BACKUP_KEY`; `backend/.env.example` đã viết lại cho đúng (Ban giám hiệu duyệt ngay trên web, không còn nút trong email; thêm `BACKUP_KEY`, `TEST_ACCOUNTS`).
- Khi chạy thật: `TEST_ACCOUNTS` **để trống**, đã **Xóa dữ liệu mẫu**, có ít nhất 2 quản trị hệ thống, đã đặt và **cất riêng** `BACKUP_KEY`, đã mở thử một bản sao lưu.
- Nhóm kiểm thử `kiem-thu/s12_golive.py` chạy web ở đúng chế độ thật (tắt tài khoản thử nghiệm) và đi hết các luồng chính bằng tài khoản do quản trị tạo.

## Giao diện mới (bản v30)

- **Menu trái có biểu tượng**; trong khu quản lý, các nhóm **tự thu gọn** (chỉ mở nhóm "Điều hành" và nhóm đang làm; mở, đóng nhóm nào web nhớ), có ô **Tìm chức năng**.
- **Trang đầu của giáo viên có dải tiết học trong ngày** (5 tiết sáng, 5 tiết chiều): ô màu là tiết đã mượn (theo trạng thái), ô gạch nối là tiết còn trống, bấm vào để đăng ký.
- Trang đăng nhập có dải nhận diện của trường; tiêu đề bảng viết thường, dễ đọc; đầu trang quản lý hiện đường dẫn vị trí.
- Sửa lỗi các nút chọn tiết bị rớt dòng ở trang Đăng ký mượn trên máy tính.
- Thêm thư viện biểu tượng `lucide-react` (ghim đúng phiên bản 0.454.0); Render tự cài khi deploy.

## Chuông thông báo (bản v31)

- **Chuông ở góc trên bên phải** mọi trang (trên điện thoại nằm trên thanh đầu trang), có số thông báo chưa đọc. Bấm vào mở **bảng thông báo trượt từ bên phải**; bấm một thông báo là mở đúng trang cần xử lý và tính là đã đọc; có nút "Đánh dấu đã đọc tất cả"; phím Esc để đóng.
- **Nhân viên thiết bị, Ban giám hiệu:** thông báo của hệ thống (phiếu mới, báo hỏng, đề nghị thanh lý, đề xuất mua sắm…), trạng thái đã đọc lưu ở máy chủ.
- **Giáo viên, tổ trưởng, thủ thư, quản trị:** thông báo về phiếu, báo hỏng của chính mình trong 3 tuần gần đây (được duyệt, bị từ chối, quá hạn trả, đã nhận trả, kết quả báo hỏng). Trạng thái đã đọc lưu trên máy đang dùng.


## v32 – Sửa form tạo tài khoản
- Gõ tên đăng nhập có dấu/khoảng trắng (VD "Trần Mai") trước đây bị máy chủ từ chối và lỗi chỉ hiện ở đầu trang. Nay ô tên đăng nhập tự bỏ dấu, viết liền ("tranmai"); gõ họ tên thì tự gợi ý (Trần Thị Mai -> maitt).
- Mật khẩu tạo sẵn ngẫu nhiên; có nhãn và gợi ý dưới từng ô; báo lỗi ngay trong form (trùng tên đăng nhập, tổ trưởng chưa chọn tổ, mật khẩu ngắn, email sai).
- Tạo xong hiện khung tên đăng nhập + mật khẩu để chép gửi cho người dùng.


## v33 – Danh mục sách thư viện THCS, sửa 2 lỗi máy chủ
- Thêm `backend/catalog/books.json`: 248 tên sách gợi ý (SGK lớp 6–9 bộ Kết nối tri thức với cuộc sống, sách giáo viên, truyện, sách tham khảo, báo – tạp chí) kèm nguồn tham khảo.
- Nhận sách theo hóa đơn: nút "Chọn từ danh mục sách THCS" để điền nhanh dòng hóa đơn. Danh mục không tự tạo sách trong kho; số lượng, đơn giá, năm xuất bản nhập theo hóa đơn thật.
- Sửa lỗi: `/api/guests?from=` ngày sai định dạng gây lỗi 500 -> nay 400; đường dẫn chứa `%00` gây lỗi 500 -> nay 400.
- Kiểm thử: 639/639 (thêm nhóm s13).


## v34 – Chỉnh giao diện
- Bảng Lịch sử ghi giảm, Bảo trì đã hoàn thành, Người dùng: gộp cột (Lý do · trạng thái, Số QĐ · giá trị, Thời gian, Kết quả, Trạng thái + thao tác) để vừa khung, không còn chữ rơi từng dòng hay nút bị cắt.
- Trang Tổng quan (Ban giám hiệu) tràn ngang 583px trên điện thoại: thêm quy tắc chung `.grid > * { min-width: 0 }` cho mọi lưới; ô số liệu thu chữ ở khổ nhỏ.
- Trang Phiếu của tôi canh trái như các trang khác.
- Sửa 4 chỗ chữ quá nhạt (tài khoản bị khóa, nhãn ô số liệu, "chưa có" đơn giá): axe 0 lỗi WCAG 2 AA trên 12 trang.
- Quét 46 trang × 3 khổ (390, 820, 1440px): 0 trang tràn ngang, 0 lỗi JavaScript. Kiểm thử API 639/639.


## v35 – Trợ lý AI dùng được DeepSeek
- Khi Google từ chối Gemini vì vị trí máy chủ ("User location is not supported"), trợ lý báo rõ lý do thay vì "đang gặp sự cố". Cách khắc phục: chạy dịch vụ Render ở vùng Oregon (xem hướng dẫn trong chat).
- Thêm DeepSeek: đặt biến `DEEPSEEK_API_KEY` trên Render là trợ lý dùng DeepSeek (model mặc định `deepseek-flash`, đổi bằng `DEEPSEEK_MODEL`). Không có biến này thì vẫn dùng Gemini.
- Tắt chế độ suy nghĩ của DeepSeek cho nhanh; vẫn dùng đủ các công cụ tra thiết bị, gợi ý theo bài, soạn phiếu.
- Báo lỗi rõ: khóa sai, tài khoản DeepSeek hết tiền.
- Kiểm thử: 647/647 (thêm s14_deepseek, dùng máy chủ DeepSeek giả trong kiem-thu/mock).

## Trợ lý AI Claude
- `ANTHROPIC_API_KEY`: khóa API Anthropic (ưu tiên chính; nếu thiếu sẽ tự chuyển sang `DEEPSEEK_API_KEY` hoặc `GEMINI_API_KEY`).
- `CLAUDE_MODEL`: mặc định `claude-haiku-5-5`.
- `AI_PROVIDER`: `auto` | `gemini` | `claude` | `deepseek` (mặc định `auto`: `claude` → `deepseek` → `gemini`).
