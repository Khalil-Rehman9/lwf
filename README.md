# LWF "Alex" Outbound Caller

Agent giọng nói AI "Alex" (ElevenLabs) gọi chủ nhà NW Los Angeles qua Twilio và đặt slot 10 phút với loan officer Tal Topel.
Một app Next.js duy nhất: dashboard cho team, webhook, cron và agent tools; Postgres là nơi giữ state.

## Stack

Next.js 15 (App Router, TypeScript), Drizzle + Postgres (Supabase), ElevenLabs Conversational AI, Twilio Voice/SMS, Tailwind, vitest, deploy Vercel.

## Cấu trúc

```
src/app/        (app)/ màn hình, api/ (auth, cron, webhooks, agent-tools, floor, health, leads)
src/lib/        gates, dispatcher, booking, rbac, settings, queries, providers
src/agents/     script-a.md, script-b.md, banned-words, sync.ts (agents:sync)
src/db/         schema, migrations, migrate, seed, set-password
tests/          vitest (DB thật, provider giả)     e2e/smoke.py  Playwright smoke
docs/           DECISIONS, SPEC_COVERAGE, test-guide   handoff/  UI preview tĩnh
.claude/        SPEC.md (nguồn chuẩn), PROJECT_PLAN.md, skills, agents
```

## Chạy local

```bash
docker run -d --name lwf-pg -e POSTGRES_PASSWORD=lwf -p 54329:5432 postgres   # DB lwf_alex
cp .env.example .env.local        # điền AUTH_SECRET, SEED_ADMIN_PASSWORD; MOCK_PROVIDERS=true
pnpm install
pnpm db:migrate && pnpm db:seed
pnpm dev                          # http://localhost:3000
```

Tạo DB `lwf_alex` trước khi migrate nếu image chưa có. Đăng nhập bằng tài khoản seed `admin` (hoặc `SEED_ADMIN_USER`), `operator`, `tal`; mật khẩu của cả ba lấy từ `SEED_ADMIN_PASSWORD`.

## Scripts

| Lệnh | Việc |
|---|---|
| `pnpm dev` / `build` / `start` | Next.js |
| `pnpm typecheck` / `lint` | tsc, next lint |
| `pnpm test` | vitest (DB `lwf_alex_test`, tự migrate) |
| `pnpm db:generate` / `db:migrate` / `db:seed` | Drizzle |
| `pnpm agents:sync` | đẩy prompt và cấu hình lên ElevenLabs |
| `pnpm users:set-password` | đặt lại mật khẩu 1 user |

## Biến môi trường (tên, mục đích, bắt buộc?)

| Nhóm | Biến | Mục đích | Bắt buộc |
|---|---|---|---|
| Core | `DATABASE_URL` | Postgres | Có |
| | `AUTH_SECRET` | ký session JWT | Có (prod) |
| | `APP_BASE_URL` | URL công khai, dùng verify chữ ký Twilio | Có (prod) |
| Chế độ | `OUTBOUND_MODE` | `live` = lớp env của LIVE; mặc định test | Không |
| | `DIALER_ENABLED` | bật dispatcher tự động | Không |
| | `MOCK_PROVIDERS` | provider giả, không gọi thật | Local/test |
| | `TEST_DIAL_COUNTRIES` | nước được gọi ở TEST, mặc định `US,VN` | Không |
| Bí mật nội bộ | `CRON_SECRET` | Bearer cho `/api/cron/*` | Có (prod) |
| | `AGENT_TOOL_SECRET` | header cho agent tools | Có (prod) |
| ElevenLabs | `ELEVENLABS_API_KEY` | cần quyền `convai_write` | Gọi thật |
| | `ELEVENLABS_WEBHOOK_SECRET` | HMAC post-call | Gọi thật |
| | `ELEVENLABS_AGENT_ID_A`, `_B` | agent Script A/B | Gọi thật |
| | `ELEVENLABS_PHONE_NUMBER_ID` | số đã import | Gọi thật |
| | `ELEVENLABS_VOICE_ID`, `ELEVENLABS_LLM` | giọng và LLM của agent (mặc định Hope, `gpt-6-luna`), áp dụng khi `agents:sync` | Không |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | API, verify webhook | Gọi/SMS thật |
| | `TWILIO_MESSAGING_SERVICE_SID`, `TWILIO_FROM_NUMBER` | gửi SMS | SMS thật |
| | `TWILIO_LOOKUP_ENABLED` | tra loại số (cell/landline) | Không |
| Seed | `SEED_ADMIN_USER`, `SEED_ADMIN_PASSWORD` | tài khoản seed | Khi seed |

## Mô hình an toàn

- Kill switch mặc định **ON**: chặn Call me, Call now, seeds, campaign. Chỉ admin tắt; operator bật được.
- Demo seeds (Settings): agent-to-agent mô phỏng bằng ElevenLabs simulation test `alex-seed-<persona>` (dùng lại, không tạo thêm), chạy tối đa ~45 s, không dùng đường dây Twilio.
- Gọi thử trong trình duyệt (Floor → New call → "Or talk in your browser"): nói chuyện với agent thật qua micro (WebRTC, `@elevenlabs/client`), không dùng đường dây điện thoại; tool và webhook hoạt động như cuộc gọi thật; tính là seeded (xem trong Calls với "Include seeded").
- LIVE cần cả hai lớp: DB `mode=live` **và** `OUTBOUND_MODE=live`; thiếu một lớp là TEST.
- TEST: mọi cuộc gọi chuyển về số test của team; số quốc tế chỉ ở TEST (`TEST_DIAL_COUNTRIES`). LIVE chỉ số US.
- 11 gate trước khi gọi (`src/lib/gates.ts`), fail closed. Không lộ số đầy đủ; xem số qua Show number (có audit).

## Vai trò

| Vai trò | Quyền chính |
|---|---|
| admin | tất cả: tắt kill switch, đổi mode, SMS, dialer, test numbers, xóa DNC, audit, agent versions |
| operator | leads, campaign, Call now, thêm DNC, Show number, bật kill switch, Health/QA |
| viewer (`tal`) | xem, ghi âm, quản lý booking |

Mọi vai trò tự đổi mật khẩu ở `/account` (chip user ở thanh trái). Ma trận đầy đủ: `src/lib/rbac.ts`.

## Deploy (Vercel)

- Deploy từ Git; đổi env xong phải redeploy.
- Supabase pooler: app dùng transaction pooler cổng **6543**; `db:migrate`, `db:seed`, `agents:sync` dùng session cổng **5432**. RLS bật cho mọi bảng.
- Cron mỗi phút (`vercel.json`) cần Vercel **Pro**; Hobby xem `docs/DECISIONS.md` mục 4.
- Đổi schema: chạy `pnpm db:migrate` trước khi push. Đổi prompt: chạy `pnpm agents:sync`.

## Lệnh hữu ích

```bash
TARGET_USER=operator NEWPW='...' pnpm users:set-password   # mật khẩu >= 12 ký tự, chỉ đọc từ env
pnpm agents:sync
TEST_DB_NAME=lwf_alex_test2 pnpm test                      # DB test riêng
```

## Tài liệu

- `docs/test-guide.md`: cách test tay và tự động
- `docs/DECISIONS.md`: các quyết định kỹ thuật
- `docs/SPEC_COVERAGE.md`: spec nằm ở file nào
- `.claude/SPEC.md`, `.claude/PROJECT_PLAN.md`: spec và kế hoạch
- `handoff/index.html`: bản xem trước UI (mở bằng trình duyệt), `handoff/README.md`
