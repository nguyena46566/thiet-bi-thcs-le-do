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

Mở terminal thứ hai và chạy `npm run dev --prefix backend`. Xem [hướng dẫn cấu hình và cập nhật](HUONG_DAN_CAP_NHAT.md) để thiết lập biến môi trường. Dùng dữ liệu mẫu hoặc cơ sở dữ liệu riêng khi kiểm thử.

## Kiểm tra trước khi cập nhật

```sh
npx tsc --noEmit
npm run build
node kiem-thu/chat-multiturn.mjs
node kiem-thu/loan-workflow.mjs
```
