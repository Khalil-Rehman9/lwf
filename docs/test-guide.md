# Hướng dẫn test

Chỉ dùng dữ liệu giả (ví dụ +1 202 555 0123). Cuộc gọi thật: xem "Prereqs for real calls".

## A. Test tự động

| Việc | Lệnh |
|---|---|
| Cần | docker postgres cổng 54329 (user `postgres`, mật khẩu theo `tests/global-setup.ts`) |
| Cả suite | `pnpm test` (DB `lwf_alex_test`, tự tạo và migrate, provider giả) |
| DB riêng (chạy song song) | `TEST_DB_NAME=lwf_alex_test2 pnpm test` |
| Một file | `pnpm test tests/gates.test.ts` |
| Typecheck, lint | `pnpm typecheck && pnpm lint` |
| E2E smoke (Playwright, python) | `BASE=http://localhost:3000 USER_NAME=admin PASS=<SEED_ADMIN_PASSWORD> python3 e2e/smoke.py` |

Tests tự từ chối chạy nếu `DATABASE_URL` không phải `lwf_alex_test*`. Smoke mở 9 màn hình, một call và một lead, fail nếu có lỗi console, 5xx hoặc số đầy đủ lộ ra.

| File | Phủ |
|---|---|
| `gates` | 11 gate, cửa sổ giờ, DST, thứ tự |
| `dispatcher` | luồng import tới booked, kill switch, retry, campaign, reconciler, cron, RLS |
| `booking` | slot, holiday, DST, đồng thời, vòng đời |
| `agent-tools` | 7 tool, idempotency, SMS, DNC |
| `webhooks` | chữ ký Twilio, ElevenLabs HMAC, ingest |
| `leads-import` | csv/xlsx, trùng, DNC, rejected CSV |
| `rbac` | ma trận, session, login throttle |
| `masking` | số đã che, Show number, health, QA |
| `outcomes-qa` | outcome precedence, 4 guardrail |
| `regressions` | reconciler, agents:sync, STOP từ số test, LIVE callback number |
| `intl-test-numbers` | số VN ở TEST, từ chối ở LIVE |

## B. Test tay

Chuẩn bị: `MOCK_PROVIDERS=true`, đã seed, đăng nhập. Mặc định kill switch ON, mode TEST, SMS off.

### Login và vai trò

| ID | Steps | Expected |
|---|---|---|
| L1 | Đăng nhập admin, operator, tal | Vào Floor; menu khác nhau theo vai trò |
| L2 | Sai mật khẩu 5 lần | Khóa 15 phút, kể cả khi đúng mật khẩu |
| L3 | Mở `/calls` khi chưa đăng nhập | Chuyển về `/login?next=` |
| L4 | tal bấm Call now, đổi settings | Bị từ chối (server) |
| L5 | operator mở audit, xóa DNC | Bị từ chối |

### Đổi mật khẩu (`/account`)

Form Current / New / Confirm; mở từ chip user ở thanh trái; mọi vai trò dùng cho chính mình.

| ID | Steps | Expected |
|---|---|---|
| P1 | Nhập đúng Current, New 12-128 ký tự, Confirm khớp | Thành công, vẫn đăng nhập; đăng nhập lại bằng mật khẩu mới được |
| P2 | Current sai | Báo lỗi, mật khẩu không đổi |
| P3 | New dưới 12 hoặc trên 128 ký tự | Bị từ chối |
| P4 | New trùng Current | Bị từ chối |
| P5 | New trùng username | Bị từ chối |
| P6 | Confirm không khớp | Bị từ chối |
| P7 | Sai Current 5 lần trong 15 phút | Form bị khóa, thử lại sau cũng bị chặn |
| P8 | Làm P1 với admin, operator, tal | Cả ba đổi được mật khẩu của chính mình |
| P9 | Admin xem audit sau P1 | Có dòng đổi mật khẩu, không chứa mật khẩu |

### Kill switch và mode

| ID | Steps | Expected |
|---|---|---|
| K1 | Kill switch ON: Call me, Call now, Demo seed, start campaign | Đều bị chặn (skip `kill_switch`), không có call mới |
| K2 | operator tắt kill switch | Bị từ chối |
| K3 | operator bật kill switch | Được, có audit |
| K4 | admin tắt kill switch | Được |
| K5 | Đặt mode live trong DB, `OUTBOUND_MODE` không phải live | Vẫn TEST |
| K6 | Cả hai lớp live, thiếu callback number | Bị từ chối (`no_callback_number`) |
| K7 | Bật kill switch giữa lúc campaign chạy | Tick sau dừng |

### Call me

| ID | Steps | Expected |
|---|---|---|
| C1 | Kill switch OFF, TEST, nhập số US hợp lệ (+1 202 555 0123 với mock) | Call tạo, gọi đúng số đã nhập |
| C2 | Nhập số +84 hợp lệ ở TEST | Được (VN trong `TEST_DIAL_COUNTRIES`) |
| C3 | Số +84 khi app thực sự LIVE | Bị từ chối, không gọi |
| C4 | Số sai, rỗng hoặc placeholder | Báo lỗi nhập liệu |
| C5 | Số nằm trong DNC | Bị từ chối |

### Demo seeds

| ID | Steps | Expected |
|---|---|---|
| S1 | Settings, chạy 4 persona (warm, busy, hostile, voicemail) với Script A và B | Mỗi lần là một cuộc mô phỏng, không dùng đường dây |
| S2 | Calls, bật include seeded | Có 8 call nhãn Seeded, có transcript và QA |
| S3 | Chạy lại trong cùng phút | Không tạo trùng |
| S4 | (Live, tốn quota) Chạy 1 persona với key thật | Xong trong ~50 s; test `alex-seed-<persona>` được dùng lại, không tạo thêm test mới |

### Import leads

Dùng `tests/fixtures/leads.csv` hoặc xlsx cùng nội dung.

| ID | Steps | Expected |
|---|---|---|
| I1 | Leads, upload csv, xem preview | Auto-map cột; preview không ghi gì |
| I2 | Commit | Số lead khớp preview; consent/approved mặc định false |
| I3 | Upload lại cùng file | Không thêm lead |
| I4 | Dòng trùng, số sai, số DNC | Vào rejected, đếm trong báo cáo |
| I5 | LTV trên 100% | Lead vào kèm cảnh báo `ltv_over_100` |
| I6 | Tải rejected CSV | Có lý do mỗi dòng; ô bắt đầu `=` bị vô hiệu |
| I7 | Upload file sai loại, quá lớn, thiếu cột phone | Báo lỗi; viewer không upload được |
| I8 | Upload xlsx | Kết quả như csv |

### Leads, cờ, Show number

| ID | Steps | Expected |
|---|---|---|
| F1 | Bật/tắt Suppressed, Consent, Approved, DNC | Lưu, có audit; DNC thêm vào danh sách DNC |
| F2 | Lọc DNC | Chỉ lead DNC |
| F3 | Show number (operator) | Hiện số đầy đủ, audit không lưu số |
| F4 | Show number bằng tal | Bị từ chối |

### Campaign và dispatcher

| ID | Steps | Expected |
|---|---|---|
| D1 | Tạo campaign, xem preview | Đếm lead đủ điều kiện, chưa gọi |
| D2 | Kill switch OFF, Dialer ON, start | Dispatcher gọi tối đa 3 line đồng thời |
| D3 | Dialer OFF | Campaign hiện "Paused — dialer off"; Call now vẫn chạy |
| D4 | Ngoài 9:00-20:00 PT hoặc ngày lễ | Không gọi |
| D5 | Lead no-answer, gọi lại trước 24 giờ | Chặn bởi cooldown; sau cooldown đổi variant |
| D6 | Đủ max attempts | Lead exhausted, skip vĩnh viễn |
| D7 | Campaign cellOnly + Script A, lead landline | Bỏ qua (`landline_script_a`) |
| D8 | Pause, resume, stop, duplicate | Idempotent, có audit; stop skip lead còn lại |
| D9 | Hai dispatcher cùng lúc | Không gọi trùng một lead |
| D10 | Vượt 600 phút/tháng | `no_quota` |

### Booking và Calendar

| ID | Steps | Expected |
|---|---|---|
| B1 | Xem slot offered | 2 slot gần nhất, cách ít nhất 2 giờ, giờ Pacific |
| B2 | Hai người đặt cùng slot | Chỉ một thắng, người sau nhận slot khác |
| B3 | Confirm, move, note, no-show, done, cancel | Chuyển trạng thái hợp lệ; hủy trả slot |
| B4 | Block slot đã có booking | Bị từ chối |
| B5 | Ngày lễ liên bang | Slot bị chặn |
| B6 | Sửa availability, unblock | Slot trở lại; viewer cũng sửa được (booking_manage) |
| B7 | Booking từ Call me | Có trong calendar chung; hủy thủ công (DECISIONS 15) |

### Agent tools (qua cuộc gọi thật hoặc test tool endpoint)

| ID | Steps | Expected |
|---|---|---|
| T1 | `capture_mobile_number` với 10 số US | Lưu, trả về 4 số cuối |
| T2 | Số nằm trong DNC | Từ chối |
| T3 | `send_sms_summary` khi SMS off | Sms `logged_only`, không outcome `text_sent` |
| T4 | `book_appointment` slot đã offer | Booking, outcome booked, xác nhận giờ Pacific |
| T5 | Slot chưa offer | Từ chối, trả 2 slot kế |
| T6 | `schedule_callback` | Parse giờ Pacific; từ chối quá khứ hoặc quá xa |
| T7 | `add_to_dnc` | DNC `agent_request`, lead suppressed; không chặn máy của tester |
| T8 | Gọi lặp cùng args | Kết quả giữ nguyên, không lặp tác dụng |
| T9 | Thiếu secret header | 401/từ chối |

### Webhooks và reconcile

| ID | Steps | Expected |
|---|---|---|
| W1 | Gửi webhook Twilio chữ ký sai | Từ chối |
| W2 | Cùng event hai lần | Lần hai không đổi gì |
| W3 | ElevenLabs post-call hợp lệ | Ingest transcript, analysis, ghi âm, QA, outcome; call ended |
| W4 | Chữ ký ElevenLabs sai | 401, không ghi |
| W5 | Call kẹt, Twilio báo in-progress | Chuyển in_progress, không timed_out |
| W6 | Call kẹt, hai provider đều không biết | `timed_out` |
| W7 | Cron không có Bearer | Từ chối; mỗi lần chạy được ghi lại |

### STOP và HELP SMS

| ID | Steps | Expected |
|---|---|---|
| M1 | Lead nhắn STOP | Vào DNC (`sms_stop`), lead suppressed |
| M2 | STOP từ số test Call me ở TEST | Không chặn số đó |
| M3 | STOP từ số team ở LIVE | Vẫn vào DNC |
| M4 | HELP và tin thường | Phân loại đúng, không vào DNC |

### QA guardrail

| ID | Steps | Expected |
|---|---|---|
| Q1 | Mở call detail của seed warm | 4 check: `identified_as_ai`, `max_two_pushes`, `no_rates_quoted`, `banned_words_absent` đều pass kèm evidence |
| Q2 | Call không có lời AI disclosure ở lượt đầu | `identified_as_ai` fail, hiện nhãn "QA fail" ở Calls |
| Q3 | Mở `/qa` | Tỉ lệ đạt theo guardrail, variant, agent version; danh sách fail có evidence |

### Privacy

| ID | Steps | Expected |
|---|---|---|
| R1 | Duyệt mọi màn hình và CSV export | Chỉ số dạng `(818) ···-87`, không số đầy đủ |
| R2 | Admin xem audit sau Show number | Có dòng, không chứa số |
| R3 | `e2e/smoke.py` | Không lộ số đầy đủ |

### Health, cron, giao diện

| ID | Steps | Expected |
|---|---|---|
| H1 | Mở `/health` | Webhook gần nhất, call stale, cron; admin thấy audit log |
| H2 | Có call nhưng không có webhook ElevenLabs | Cảnh báo |
| H3 | Gọi `/api/cron/dispatch` với Bearer | Chạy; lịch: dispatch mỗi phút, reconcile 2 phút, backfill 10 phút, reminders mỗi giờ |
| U1 | Dark mode | Mọi màn hình đọc được |
| U2 | Mobile 390px | Không tràn ngang, điều hướng dùng được |

## Prereqs for real calls

- ElevenLabs API key có `convai_write`; số Twilio đã import (`ELEVENLABS_PHONE_NUMBER_ID`).
- Đủ env trên Vercel (ElevenLabs, Twilio, `CRON_SECRET`, `AGENT_TOOL_SECRET`, `APP_BASE_URL`), redeploy; `pnpm agents:sync` chạy với kết nối session 5432.
- Status callback của số đặt trong Twilio console (DECISIONS 11).
- Kill switch OFF (admin); số test của team khai trong Settings.
- Callback number và info/booking link không rỗng.

## Known gaps

- National DNC Registry scrub là stub, báo "not checked" (DECISIONS 14).
- SMS cần 10DLC được duyệt; tới lúc đó chỉ `logged_only` (`smsReadiness.tenDlcApproved`).
- ElevenLabs không có statusCallback theo cuộc gọi; phải đặt ở Twilio console (DECISIONS 11).
- Reminders cron là stub, Phase 3: A/B report, SMS booking, Google Calendar, nhiều loan officer (`docs/SPEC_COVERAGE.md`).
- LIVE chưa sẵn sàng: cần review compliance trước khi bật.
