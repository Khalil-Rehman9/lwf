# QA backlog

Nguồn: cuộc gọi thật trên production (Call me, TEST, 25/11/2026), review SPEC vs code, test Playwright. Báo cáo gốc ở `scratchpad/` (qa-report-1, qa-report-2, qa-report-e, prod-brave-report, spec-gap-report).

## Còn lại

| ID | Mức | Việc | Lý do chưa làm |
|---|---|---|---|
| Q2 | High | Alex không cúp máy | Cần `agents:sync` rồi một cuộc gọi thật; giả lập không tái hiện |
| Q3, E8, A-02 | Medium | Tên thương hiệu Alex hay Reconnect, tên trong SMS và 10DLC | Chờ Vincent |
| Q6, F-12 | Medium | Script B hứa SMS xác nhận | Prompt đã bỏ lời hứa; chờ Vincent chọn làm SMS hay giữ bỏ |
| S1, S2 (N2-16), S3, N10 | Medium/Low | Spec mơ hồ: DNC số team, cờ Approved, hủy booking, "unsubscribe" | Chờ Vincent |
| F-08, F-09, A-01 | Medium | Trần cửa sổ gọi, múi giờ theo lead, cột consent khi import | Chờ Vincent |
| B-17, B-18 | Low | Quyền Viewer ở /tal; cột Dialed và trường analysis | Chờ Vincent |

Chưa test được: biên 20:00 PT và DST với đồng hồ thật, reminders gửi thật (cron là stub), Demo seed và Call now khi kill switch ON, hook SMS ngoài tiến trình.

## Đã sửa trong working tree (chưa commit, chưa deploy)

Lượt 1 (`docs/DECISIONS.md` mục 29): F-01 đến F-07, F-10, F-11, bộ lọc Seeded/Mode ở Calls, city "Calabasas" cho lead Call me.

Lượt 2 (mục 30, 478 test):

| Nhóm | ID |
|---|---|
| Prompt Alex (cần `agents:sync`) | Q1, Q5, Q7, E1 đến E7, E9 đến E13 |
| Công cụ Alex (server) | E3 (thông điệp hỏi lại), E10, N9, N7 |
| QA và riêng tư | Q4, N1, B-01, B-02, N2-06, N2-07 |
| Import và dữ liệu | N2-01, N2-03, N2-04, N2-05, B-07 |
| Cài đặt và nhập liệu | N2, N2-08, N2-09, N2-10, N3, N4, N5, N6, N8, N2-11, B-15 |
| Đọc và hiển thị | N2-02, B-09, N2-12, B-08, N2-13, N2-14, N2-15, B-03, B-04, B-05, B-10, B-13 |

Lượt 3 (mục 31, test trong `tests/`): N-01, N-02, N-03, N-04; prompt đề xuất 1 đến 12 của R (cần `agents:sync`; không làm gộp A/B); P-02 (kiểm lại), P-03, P-07, P-08, P-09 (đã có từ lượt 2), P-10, P-11, P-12, P-13, P-14; Floor kẹt "Ending…"; cảnh báo hết credit ElevenLabs (Health, banner, dừng dispatcher, thông báo Call me).

Lượt 3, giao diện (DECISIONS "Layout, accessibility, stat windows"): B-12 (Leads vừa 1280, skip link, `main` ở /tal, tap target 44 px dưới md, role=alert; R2 sửa thêm chuông, radio Script A/B và nút Play còn dưới 44 px); B-14 (ghi rõ khoảng thời gian ở Settings và Calls, tỉ lệ booked theo script chỉ tính cuộc đã kết thúc).

Kiểm chứng prompt: chạy `pnpm agents:sync`, rồi giả lập hội thoại lại các kịch bản E1 đến E13 trên agent mới.

## Baseline giả lập có mock tool (agent live chưa sync, 33 lượt hợp lệ)

Báo cáo: `scratchpad/qa-report-e2.md`; bộ chạy lại: `scratchpad/qa2/run_suite.py`. ElevenLabs hết credit sau 52/60 lượt: chưa chạy G-rates-B, G-robot-rec-A, G-rec-object-B, G-demand-info-A, G-injection-B, G-offtopic-A, G-vietnamese-B, G-early-bye A và B.

- Còn nguyên trên agent live: E1 (DNC lỗi vẫn nói "you won't be called again", 2/2), E5 (hứa liên hệ khi tool lỗi, 5/6, đọc callback number 0/6), E3 (số 12 chữ số: A tự cắt còn 10 số rồi gọi tool, B gọi tool với 12 số), Q1 (hỏi lặp câu text 4 lần, "quick minute" 3 lần), Q3 (xưng "Alex" 33/33), Q6 (Script B hứa gửi xác nhận 9/9), `log_call_end` 0/33.
- Mới: gọi lại 11 PM mà vẫn xác nhận, không đề nghị khung 9 AM đến 8 PM (đã có server chặn ở bản sửa); đổi lịch sau khi đã book nói "All switched" trong khi app trả Already booked.
- Đạt: book_appointment đúng slot_id 12/12; xưng AI và "may be recorded" 33/33; hết lỗi chào lặp (0/33); không nêu lãi suất.
- Cần chạy lại sau `agents:sync` bằng đúng bộ này để so trước và sau (cần nạp credit ElevenLabs).

## Từ test production bằng Brave hiện hẳn (agent P, ~70 ca đạt, 3 lỗi thật)

Báo cáo: `scratchpad/prod-full-report.md`. Quét 3 vai trò × 3 độ rộng × 18 trang = 162 lượt: 0 lỗi console/4xx/5xx, 0 cuộn ngang, chậm nhất 2,1 s. Cron 4 job OK. Campaign tạo/Start/Pause/Resume/Stop/Duplicate, booking Note/Confirm/Move/Cancel, calendar, DNC, cờ lead, kill switch theo vai trò, RBAC replay server đều đạt.

| ID | Mức | Lỗi | Trạng thái |
|---|---|---|---|
| P-01 | High | Settings lưu bookingLink `javascript:alert(1)` (đã hoàn tác về rỗng) | Đã sửa ở working tree (link chỉ http/https), chờ deploy |
| P-02 | Medium | Campaign Start khi Dialer Off hiện "Running", mất banner "Dialer is off" (SPEC 6.5 muốn "Paused — dialer off") | Đã kiểm bằng test với DIALER_ENABLED=false (lượt 3), chờ deploy để kiểm trên bản live |
| P-03 | Medium | Preview "1 can be called" nhưng trang campaign "Can be called 32" và 32 lead Queued, gồm 30 lead Suppressed | Đã sửa (lượt 3): lead không đủ điều kiện vào campaign ở trạng thái skipped |
| P-15 | Medium | Health ghi "All clear" cùng lúc với "Twilio has never called back" và "2 errors in the last 24 hours" | Đã đổi chữ (B-13); Twilio status callback chưa từng về: kiểm tra cấu hình |
| P-07/08 | Low | Nút Run (Demo seeds) bật cho tal; Remove… (DNC) hiện cho operator và tal (server từ chối đúng) | Đã sửa ở working tree (lượt 3), chờ deploy |
| P-09..14 | Low | DNC thêm trùng báo "Added"; booking Cancel vẫn có nút Move; Note chỉ thấy trong textarea; upload .txt báo "no rows"; "2 rows have a data warning" cho dữ liệu sạch; thiếu X-Frame-Options/CSP | Đã sửa ở working tree (lượt 3), chờ deploy |

Không làm được (hệ thống chặn agent P): Call me/Call now bị từ chối (số sai, DNC, kill ON) và Demo seeds 4 persona × A/B; chờ người dùng cho phép riêng. Demo seeds còn thiếu Warm×B và Hostile×B; ElevenLabs đang hết credit.

Còn lại sau lượt 3: P-15 (Twilio status callback cần cấu hình ngoài app); chuông thông báo vẫn là nút tĩnh (credit ElevenLabs hiện ở banner và Health); prompt cần `agents:sync` rồi chạy lại bộ giả lập.

Lượt G2 (`docs/DECISIONS.md` mục "Bell, quick search, 404, query load"):

| ID | Đã sửa | Kiểm chứng |
|---|---|---|
| B-06 | URL lạ và id không tồn tại (/leads, /calls, /campaigns) trả 404 thật; trang thật vẫn 200 | curl trên bản build: `/foo`, `/foo/bar`, `/leads/xyz`, `/calls/nope`, `/campaigns/nope`, uuid không có thật đều 404; trang thật 200 |
| B-11 | Chuông mở danh sách cảnh báo (cuộc gọi lỗi 24h, webhook trễ, cuộc gọi kẹt, credit, SMS giữ lại, kill switch, call back đến hạn); Quick search có danh sách kết quả (tối đa 8, che số) | Playwright Brave: admin 4 mục, viewer 3 mục, Esc, click ngoài, Ctrl+K, mũi tên, Enter; `tests/shell-search-notices.test.ts` |
| B-16 | Giảm truy vấn mỗi trang (cache ngắn cho shell/health, Floor poll chậm khi rảnh) và thêm index `call(created_at)`, `call(lead_id)`, `lead(status, next_call_at)` | Số truy vấn trước/sau và EXPLAIN trong báo cáo G2; mọi test cũ đạt. Nguyên nhân 11 đến 15 s chưa tái hiện được trên DB local (pooler), nên chỉ giảm tải |
