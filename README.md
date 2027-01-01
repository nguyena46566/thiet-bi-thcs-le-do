# Website Quản lý Thiết bị THCS Lê Độ

Website hỗ trợ đăng ký mượn, duyệt và bàn giao thiết bị, quản lý kho, kiểm kê và báo cáo. Trợ lý thiết bị giúp tra cứu theo bài học, kiểm tra lịch và chuẩn bị bản nháp phiếu mượn.

## Cấu trúc dự án

| Thư mục | Nội dung |
|---|---|
| [src](src/) | Giao diện React và TypeScript |
| [backend](backend/) | API Express, nghiệp vụ và lưu trữ dữ liệu |
| [public](public/) | Ảnh và tài nguyên tĩnh |
| [kiem-thu](kiem-thu/README.md) | Kịch bản kiểm thử |
| [docs](docs/README.md) | Sơ đồ hệ thống, bảng kiểm thử và tài liệu trợ lý |

## Chạy cục bộ

Cài Node.js 24 và chạy các lệnh sau ở thư mục gốc.

```sh
npm ci
npm ci --prefix backend
npm run dev
```

Mở terminal thứ hai và chạy `npm run dev --prefix backend`. Tham khảo [mẫu cấu hình backend](backend/.env.example) khi thiết lập biến môi trường. Dùng dữ liệu mẫu hoặc cơ sở dữ liệu riêng khi kiểm thử.

## Kiểm tra trước khi cập nhật

```sh
npx tsc --noEmit
npm run build
node kiem-thu/chat-multiturn.mjs
node kiem-thu/loan-workflow.mjs
```

## Email nhắc hạn trả

GitHub Actions chạy lịch nhắc lúc 07:30 giờ Việt Nam. Biến kho mã nguồn
`AUTO_RETURN_REMINDERS` đặt thành `true` để bật riêng lịch này. Lịch chỉ áp dụng
cho phiếu đang mượn, có email người mượn và đến hạn vào ngày mai hoặc đã quá
hạn. Phiếu quá hạn được nhắc tối đa một lần trong hai ngày. Cấu hình email
nghiệp vụ trên giao diện vẫn áp dụng cho các thao tác gửi thủ công.
