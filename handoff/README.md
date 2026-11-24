# Alex (Light Work Finance): bản xem trước giao diện (UI handoff)

Một file duy nhất `index.html` (CSS và JS nhúng sẵn, không cần build, không gọi mạng ngoài trừ Google Fonts Inter và JetBrains Mono). Dữ liệu hoàn toàn giả: tên bịa, số điện thoại che dạng `(818) ···-0036`, không có mật khẩu hay secret.

## Cách mở

Mở thẳng `handoff/index.html` bằng trình duyệt (double click hoặc kéo vào cửa sổ). Địa chỉ có dạng `index.html#/floor`, nên có thể gửi link tới từng trang.

## Bên trong

- Thanh **Preview** màu tối ở trên cùng (không thuộc sản phẩm): đổi vai trò (admin, operator, tal = viewer), sáng/tối, Mode Test/Live, Kill switch, Dialer On/Off. Trên một số trang có thêm nhóm trạng thái riêng.
- Thanh bên trái là điều hướng của app (trên điện thoại thành dải cuộn ngang).
- Trang **Overview**: lưới thẻ dẫn tới mọi màn hình và bảng token.

## Danh sách trang (12)

| Route | Trang | Có gì đáng xem |
|---|---|---|
| `#/login` | Login | 4 trạng thái: mặc định, sai mật khẩu, bị khóa 15 phút, đang đăng nhập |
| `#/floor` | Floor | Thẻ cuộc gọi ringing, in progress (đồng hồ chạy), Stale; booked today; call back; tab Calls to make và Tal's calendar; nhóm Preview "Live calls / Empty" |
| `#/calls` | Calls | Bộ lọc, bảng, nhãn Seeded và QA fail, Export CSV |
| `#/call-detail/c1` | Call detail | Ghi âm, transcript, tool calls, analysis, texts, QA checks, lead, booking. Thử `c4` (QA fail), `c6` (voicemail, chưa có ghi âm) |
| `#/leads` | Leads | Số che, công tắc cờ (Suppressed, Consent, Approved, DNC), Call now, upload |
| `#/lead-detail/l1` | Lead detail | Liên hệ, tài sản và khoản vay, outreach, ghi chú. Thử `l4` (cảnh báo), `l6` (DNC, LTV trên 100%) |
| `#/campaigns` | Campaigns | Trạng thái, funnel, chi tiết Skipped; "Paused — dialer off" khi tắt Dialer |
| `#/calendar` | Calendar | Lưới tuần và danh sách, ô Open/Booked/Confirmed/Blocked, lễ Thanksgiving bị chặn, panel chi tiết ô, availability |
| `#/dnc` | Do not call | Thêm số, gỡ có lý do (chỉ admin) |
| `#/settings` | Settings | Kill switch, Outbound mode (2 lớp), SMS và 10DLC, dialer, test numbers, demo seeds, integrations, agent versions |
| `#/health` | Health | Webhook, cron, thống kê lỗi, audit log (admin); nhóm Preview "All clear / Alerts" |
| `#/qa` | QA | Tỉ lệ đạt theo guardrail, danh sách cuộc gọi fail |

Phân quyền theo ma trận trong SPEC: viewer không thấy Health và QA, các nút bị vô hiệu hóa (màu xám, có tooltip lý do); operator không tắt được kill switch, không đổi mode, SMS, dialer; chỉ admin gỡ DNC.

Các trạng thái xem được: live call ringing / talking / stale, booked today, kill switch bật (banner và badge), "Paused — dialer off", badge TEST/LIVE, ngày lễ bị chặn trên lịch.

## Design token đã dùng

- Màu thương hiệu: `#108474` (brand), nền chip `rgba(16,132,116,.10)`, chữ brand `#0d6e61`. Canvas `#f6f7f8`, thẻ `#ffffff`, viền `#e5e7eb`, chữ `#111827`, phụ `#6b7280`.
- Tông trạng thái: OK `#065f46` trên `#ecfdf5`, Warn `#92400e` trên `#fffbeb`, Error `#991b1b` trên `#fef2f2`, Info `#075985` trên `#f0f9ff`. Có bộ biến riêng cho dark.
- Chữ: Inter 400 đến 700; JetBrains Mono cho eyebrow và mã. Tiêu đề trang 32px, đậm 600, letter-spacing -0.025em.
- Bo góc: thẻ 22px, panel 18px, ô nhập 14px, nút và pill 999px. Đổ bóng nhẹ `0 1px 2px / 0 10px 30px`, nâng khi hover `0 18px 40px`.
- Chuyển động: nút nhích lên 1px trong 0.18s, thẻ nâng 3px khi hover, trang trượt vào 0.35s, xung nhịp cho cuộc gọi đang đổ chuông, sóng âm khi Alex đang nói, nền hero trôi chậm. Tắt hết khi `prefers-reduced-motion`.
- Bố cục: thanh Preview 36px, rail trái 216px, thanh trên kính mờ (blur), nội dung tối đa 1280px. Dưới 760px rail thành dải cuộn ngang; dưới 900px lưới hai cột xếp thành một cột.

## Khác với app thật

App thật dùng thanh điều hướng ngang trên cùng; bản xem trước này theo bố cục rail bên trái của mẫu Anar để dễ duyệt. Nội dung, nhãn, cột bảng, quy tắc vai trò bám sát code trong `src/app/(app)/**`. Lưới bộ lọc, phân trang, upload, export chỉ là minh họa (hiện thông báo nhỏ), không xử lý dữ liệu.
