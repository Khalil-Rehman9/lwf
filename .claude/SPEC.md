# Light Work Finance — "Alex" AI Outbound Caller · Spec v1.0

App: https://lwf-pilot.vercel.app

---

## 1. Tổng quan

**Mục tiêu:** AI voice agent "Alex" gọi outbound cho chủ nhà có nhiều equity ở khu Tây Bắc LA (Calabasas, Agoura Hills, Hidden Hills, Tarzana, West Hills, Woodland Hills, Westlake Village, Encino), giới thiệu ý tưởng dùng **HELOC** để rút tiền mà không động vào khoản vay thứ nhất lãi thấp, và đặt lịch 10 phút với loan officer **Tal Topel**.

**Hai kịch bản:**
- **Script A — text first:** xin phép nhắn tin → lấy số mobile → gửi SMS tóm tắt → đề nghị lịch với Tal.
- **Script B — book first:** đề nghị lịch với Tal ngay.

**KPI chính:** số lịch "Booked with Tal" / số cuộc gọi được trả lời.

**Stack:** Next.js (Vercel), ElevenLabs Conversational AI (2 agent: variant A, variant B), Twilio Voice + SMS, DB quan hệ, Vercel Cron.

---

## 2. Thuật ngữ

| Term | Nghĩa |
|---|---|
| AVM | Giá trị nhà ước tính tự động |
| LTV | Tổng nợ / AVM |
| Equity | AVM − tổng nợ |
| 1st rate | Lãi suất khoản vay thứ nhất |
| HELOC | Home Equity Line of Credit |
| DNC | Do Not Call |
| Test mode | Mọi số lead được remap sang Team test numbers |
| Seeded call | Call agent-to-agent với persona giả (warm / busy / hostile / voicemail) |
| Outcome | Kết quả cuối của call |
| 10DLC | Đăng ký Twilio cho SMS A2P tại Mỹ |

---

## 3. Vai trò & phân quyền

| Quyền | admin | operator | viewer (Tal) |
|---|---|---|---|
| Xem Floor, Calls, Leads, Calendar | ✓ | ✓ | ✓ |
| Nghe recording, xem transcript | ✓ | ✓ | ✓ |
| Confirm / move / note booking, edit availability | ✓ | ✓ | ✓ |
| Upload leads, sửa cờ lead | ✓ | ✓ | — |
| Call now / Call me / Demo seeds | ✓ | ✓ | — |
| Tạo / pause / resume / stop Campaign | ✓ | ✓ | — |
| Thêm DNC | ✓ | ✓ | — |
| Xoá DNC | ✓ | — | — |
| Bật Kill switch | ✓ | ✓ | — |
| Tắt Kill switch, Switch to live, SMS sending, Dialer & links, Team test numbers, Agent versions | ✓ | — | — |

Quyền được kiểm tra ở server (API / server action).

---

## 4. Luồng end-to-end

```
Upload lead file → Normalize + validate → Lead
  → Campaign (filter ZIP/City, variant, max attempts, cell only)
  → Dispatcher (cron) → Pre-dial gates → Outbound call (Twilio + ElevenLabs)
  → Conversation (Script A/B) → Agent tools
  → Webhooks → Call outcome + transcript + recording + analysis
  → SMS (Script A) → Booking trên Tal's calendar
  → Retry / callback / DNC / done
```

### 4.1 Pre-dial gates
Chạy ở server, ngay trước khi dial, theo thứ tự. Gate fail → không dial, ghi `skipReason`.

1. Kill switch OFF.
2. Mode: TEST → remap số sang Team test numbers; LIVE → chỉ khi DB mode = live **và** env `OUTBOUND_MODE=live`.
3. `DIALER_ENABLED=true` (dispatcher tự động).
4. Trong call window theo giờ địa phương của lead (mặc định 9:00–20:00), không phải ngày lễ.
5. Số không thuộc DNC (so theo E.164).
6. Lead không `suppressed`.
7. LIVE: lead có `consent = true`.
8. Lead không có call nào đang chạy (lock ở DB).
9. Chưa vượt `maxAttempts`, đã qua cooldown (trừ callback đúng hẹn).
10. Script A + `cellOnly` → bỏ qua landline.
11. Còn quota phút tháng và còn slot concurrency.

### 4.2 Test mode
- Mỗi lead được remap **deterministic** sang 1 số trong Team test numbers.
- Trong cùng một call, số dial và số nhận SMS là cùng một số test.
- Call me chỉ gọi tới số hợp lệ người dùng nhập (không dùng placeholder).

---

## 5. Data model

**Lead**
`id, sourceFile, ownerNames, firstNames[], address, city, state, zip, propertyType, yearBuilt, phoneE164, phoneType(cell|landline|unknown), altPhones[], mobileCaptured, avm, totalDebt, equity, ltv, firstRate, lender, doNotMail, suppressed, consent, consentSource, consentAt, approved, dataWarnings[], status(new|in_progress|booked|callback|declined|removed|exhausted), attempts, lastCalledAt, nextCallAt, createdAt`

**Campaign**
`id, name, filters{zips[], cities[]}, variantMode(A|B|AB_alternate), maxAttemptsPerLead, cellOnly, includeDoNotMail, status(draft|running|paused|completed|stopped), createdBy, createdAt`

**CampaignLead**
`campaignId, leadId, attemptNo, state(pending|queued|dialing|done|skipped), skipReason, assignedVariant`

**Call**
`id, leadId, campaignId?, source(campaign|call_now|call_me|seed), variant, agentVersionId, dialedNumber, mode(test|live), twilioCallSid, elevenConversationId, status, outcome, outcomeSource, endedBy, startedAt, answeredAt, endedAt, durationSec, recordingUrl, transcript(json), analysis(json), qaChecks(json), isSeeded, createdAt, updatedAt`

- Status: `queued → dialing → ringing → in_progress → ended` (không chuyển ngược).
- Outcome: `booked | text_sent | callback | declined | voicemail | no_answer | busy | wrong_number | removed | failed | timed_out`.

**ToolCall**
`id, callId, name, args(json), result(json), at`

**Sms**
`id, callId?, leadId, to, from, body, direction(out|in), status(logged_only|queued|sent|delivered|failed|undelivered), twilioSid, createdAt`

**Booking**
`id, leadId, callId?, startAt(UTC), tz, durationMin(10), status(booked|confirmed|moved|cancelled|no_show|done), notes, createdBy(agent|user)`

**Availability**
`id, weekday|date, start, end, type(open|blocked), tz(America/Los_Angeles)`

**Holiday**
`id, date, name`

**Dnc**
`id, phoneE164, leadId?, reason(agent_request|sms_stop|manual|import), callId?, createdBy, createdAt`

**Setting**
Kill switch, outbound mode, SMS enabled, team test numbers, max concurrent calls, minutes cap/month, call window start/end, callback number, info link, booking link, cooldown hours, stale thresholds.

**AgentVersion**
`id, variant, version, elevenAgentId, promptHash, active, createdAt`

**AuditLog**
`id, actor, action, entity, before, after, at`

---

## 6. Màn hình

### 6.1 Floor (`/`)
- Header động: số line đang gọi, số call hôm nay, số booked hôm nay, nhóm lead đang gọi (theo campaign).
- Badge mode (Test / Live), phút đã dùng / cap.
- Tabs: Floor · Calls to make (tổng lead pending của campaign đang chạy) · Tal's calendar.
- **Test Alex on your phone:** tên, số, script A/B → Call me.
- Thẻ live call: tên lead, city, status, timer, tiến độ kịch bản (Opener → Permission to text → Number captured → Text sent → Booked with Tal), câu Alex nói gần nhất, link mở call.
- Call quá ngưỡng thời gian → nhãn "Stale", không tính vào số line đang gọi.
- Khối "Booked with Tal today" và "Asked for a call back".
- Mặc định loại Seeded call khỏi số liệu.

### 6.2 Calls (`/calls`)
- Filter: outcome, variant, source, mode, date range, seeded, QA fail.
- Cột: When, Homeowner (+ nhãn Seeded), Dialed (masked), Variant, Length, Outcome, Play / Open.
- Export CSV.

### 6.3 Call detail (`/calls/[id]`)
- Recording player, Re-fetch recording, Re-ingest.
- Transcript theo turn + timestamp; tool call hiển thị dạng chip.
- Lead panel: AVM, equity, LTV, 1st rate, lender, dialed number (ghi "test phone" khi test).
- Call meta: started, length, variant, agent version, outcome source, ended by.
- Analysis: summary, outcome, use_case, objection, summary_line, callback_note, mobile_number.
- QA checks: `max_two_pushes, no_rates_quoted, identified_as_ai, banned_words_absent` (pass / fail).
- Texts: nội dung, người nhận, trạng thái.
- Booking liên quan.

### 6.4 Leads (`/leads`)
- **Upload** .xlsx / .csv (title-company export hoặc sheet có name, phone, city).
- **Import pipeline:**
  - Map cột, normalize phone → E.164, xác định cell / landline (Twilio Lookup nếu bật).
  - Dedupe theo phone + address.
  - Validate: `equity ≤ AVM`, `ltv ≈ totalDebt / avm`, cảnh báo LTV > 100% → ghi `dataWarnings`.
  - Đối chiếu DNC.
  - Báo cáo import: tổng dòng, added, duplicate, invalid phone, DNC, warnings.
- Filter: ZIP, city, cell only, status, flags, search. "Show numbers" chỉ admin / operator, ghi audit log.
- Cờ lead (Suppressed, Consent, Approved, DNC) dạng toggle có trạng thái rõ.
- **Call now:** chạy đủ pre-dial gates; TEST cho chọn số test (auto / cụ thể); chọn variant A / B.
- **Lead detail:** lịch sử call, SMS, booking, attempts, ghi chú.

### 6.5 Campaigns (`/campaigns`)
- Tạo: tên, ZIP / City filter (none = all), variant mode (A, B, A/B alternate), max attempts / lead, cell only, include "Do Not Mail = Exclude".
- Preview số lead đủ điều kiện sau gates.
- Status phản ánh dispatcher thật; dialer tắt → "Paused — dialer off".
- Actions: pause, resume, stop, duplicate.
- Stats: leads, to go, calls, answered, booked, skipped theo reason.

### 6.6 Tal's calendar (`/calendar`)
- Week view (Pacific time) + list view. Trạng thái: open / booked / confirmed / blocked.
- Click booking → confirm, move, cancel, notes, no-show, done.
- Click open slot → block hoặc book thủ công.
- Edit availability → định nghĩa các slot Alex được đề xuất.
- Holiday tự block.
- Một slot chỉ có một booking active (ràng buộc DB, đặt lịch trong transaction).

### 6.7 Do not call (`/dnc`)
- Danh sách: số (masked), lead, reason, thời gian, link call.
- Thêm thủ công; xoá cần admin + lý do + audit log.
- Nguồn: agent request, SMS STOP, manual, import.

### 6.8 Settings (`/settings`)
- **Safety:** Kill switch; SMS sending (chỉ bật được khi đủ readiness); Outbound mode (test / live, 2 lớp DB + env); Team test numbers.
- **Dialer & links:** max concurrent, minutes cap / month, call window start / end, callback number, info link, booking link, cooldown hours, stale thresholds.
- **Demo seeds:** Warm → books Thursday · Busy → call back after 5 · Hostile → take me off · Voicemail greeting.
- **Agent versions:** lịch sử version theo variant, version active, prompt hash.
- **Integrations:** trạng thái ElevenLabs, Twilio, messaging service, 10DLC; ID hiển thị dạng masked, không hiển thị secret.

---

## 7. Voice agent

### 7.1 Dynamic variables
`homeowner_first_name, homeowner_full_name, city, lo_name, company, variant, offered_slots[], callback_number, is_test`

- `homeowner_first_name`: tên đầu của chủ nhà, loại bỏ các từ như Trust, Family, Living, Revocable, Rlt, Fmtr. Không có tên → câu chào trung tính.
- `offered_slots`: 2 slot gần nhất còn trống, đã trừ holiday / blocked / đã đặt.

### 7.2 Kịch bản
- **Opener:** chào bằng tên chủ nhà, tự giới thiệu là AI assistant của Tal (Light Work Finance), hỏi có tiện nói chuyện.
- **Hook:** nhà có nhiều equity; ý tưởng HELOC giữ nguyên khoản vay thứ nhất lãi thấp.
- **Script A:** xin phép text → lấy mobile (đọc lại 4 số cuối) → gửi SMS → đề nghị 2 slot → book.
- **Script B:** đề nghị 2 slot → book → xin số để gửi xác nhận.
- **Objections:**
  - Bận → hẹn callback.
  - "Are you a robot?" → xác nhận là AI.
  - Không quan tâm → cảm ơn, kết thúc.
  - "Take me off the list" → thêm DNC, xác nhận, kết thúc.
- **Voicemail:** lời nhắn ngắn + callback number, không nêu thông tin tài chính.

### 7.3 Guardrails
- Tự xưng là AI ở opener.
- Tối đa 2 lần push.
- Không nêu lãi suất, không tư vấn / cam kết khoản vay.
- Không dùng banned words.
- Không đọc AVM / equity / lender cho người nghe.

Mỗi call được chấm theo các guardrail trên trong post-call analysis.

### 7.4 Agent tools
Server endpoint, xác thực secret, idempotent theo `conversationId + tool + args`.

| Tool | Input | Effect |
|---|---|---|
| `capture_mobile_number` | number | Validate số US 10 chữ số, lưu `mobileCaptured` |
| `send_sms_summary` | — | Gửi SMS tới `mobileCaptured` (TEST: số test của call) |
| `book_appointment` | slot | Tạo Booking trong transaction, trả về ngày giờ xác nhận |
| `schedule_callback` | datetime, note | Set `nextCallAt`, outcome callback |
| `add_to_dnc` | — | Tạo Dnc, outcome removed |
| `end_call` | reason | Kết thúc call |

### 7.5 SMS template
```
Hi {first_name}, Alex (an AI assistant for Light Work Finance). As promised, here's the short summary on using home equity without touching your first-mortgage rate: {info_link}. Our team can walk you through it in 10 minutes: {booking_link}. Reply STOP to opt out.
```

---

## 8. Tích hợp

- **ElevenLabs:** outbound call qua Twilio phone number; post-call webhook (transcript, analysis, recording), xác thực HMAC.
- **Twilio Voice:** `statusCallback` đủ event `initiated ringing answered completed`; xác thực `X-Twilio-Signature`.
- **Twilio SMS:** Messaging Service + 10DLC; status callback; inbound webhook xử lý STOP / HELP (STOP → DNC).
- **Vercel Cron:**
  - Dispatcher: mỗi 1 phút.
  - Reconciler (đồng bộ call quá ngưỡng với Twilio / ElevenLabs, không xác định được → `timed_out`): mỗi 2 phút.
  - Backfill recording / transcript: mỗi 10 phút.
  - Booking reminder: mỗi giờ.
- Webhook trả `200` nhanh, xử lý idempotent.

Ngưỡng stale mặc định: queued / dialing / ringing > 3 phút; in_progress > 20 phút.

---

## 9. Non-functional

- **Auth:** đăng nhập bắt buộc cho toàn app; chỉ webhook public (có xác thực chữ ký); header `noindex`.
- **PII:** số điện thoại masked mặc định; xem số đầy đủ ghi audit log; không log số / transcript đầy đủ ở production.
- **Secrets:** chỉ ở env.
- **Idempotency:** dial, webhook, tool call, SMS.
- **Concurrency:** lock theo lead ở DB; đếm line theo call đang chạy chưa stale.
- **Observability:** log theo `callId`; trang health (webhook gần nhất, số call stale, lỗi 24h); alert khi webhook ngừng về > 10 phút.
- **Timezone:** lưu UTC, hiển thị Pacific time.
- **Audit log:** Settings, mode, DNC, campaign, agent version.

---

## 10. Compliance

- LIVE chỉ gọi lead có `consent = true`, lưu `consentSource`, `consentAt`.
- Scrub National DNC Registry + internal DNC khi import và trước khi dial.
- Call window theo giờ địa phương của lead; không gọi ngày lễ.
- AI disclosure ở opener.
- Recording disclosure ở opener khi có ghi âm.
- SMS chỉ gửi sau khi người nghe đồng ý trong call, có "Reply STOP", STOP tự động vào DNC.
- Không nêu lãi suất / điều khoản vay.

---

## 11. Phạm vi theo phase

### Phase 1 — Core pilot
- Auth + phân quyền
- Lead import + validation
- Campaign + dispatcher + pre-dial gates
- Call lifecycle + webhooks + reconciler
- Voice agent A/B + tools
- Floor, Calls, Call detail, Leads, Campaigns, Calendar (holiday, chống double-book), DNC, Settings
- SMS readiness + trạng thái SMS + STOP handling

### Phase 2 — Go-live
- Consent gate + DNC Registry scrub
- Recording disclosure, call window theo timezone lead
- Health page + alert
- Audit log
- QA dashboard (tỷ lệ pass guardrail theo variant / version)

### Phase 3 — Scale
- Báo cáo A/B: answer rate, text-sent rate, booking rate theo variant + agent version
- Booking lifecycle: SMS xác nhận, reminder 24h / 1h, reschedule, no-show
- Google Calendar sync cho Tal
- Callback queue ưu tiên lead tới hạn `nextCallAt`
- Multi loan officer
