# CLAUDE.md - LCM Service (legacy-lcm)

Hệ thống quản lý thu hồi nợ (Loans Collection Management) cho VPLS Hoàn Kim, chạy PROD. NestJS 8 + TypeScript 4, TypeORM (MongoDB), MSSQL (`mssql`), RabbitMQ. Đây là nhánh **`stable`** = nhánh deploy; bản chạy prod phải khớp một commit/tag của nhánh này (xem mục Prod LCM: hiện `stable` đang chậm 1 commit so với prod). Tài liệu team (CR, changelog, runbook, backlog) nằm ở Drive `teams/04fbaec5/` (dùng bản mới nhất ở đó khi mâu thuẫn).

## Quy trình team Hoàn Kim (bắt buộc)
1. **CR trước, code sau.** CR ở Drive `specs/change-requests/CR-NNNN-<slug>.md` (+ INDEX), cần trạng thái **Đã duyệt** của anh Dũng. Hotfix khẩn: làm tối thiểu, báo anh ngay, bổ sung CR sau. Repo giữ `docs/change-requests/CR-NNNN-<slug>/plan.md` (dòng đầu là link CR trên Drive) khi CR có kế hoạch kỹ thuật.
2. **Nhánh:** nguồn là **`stable`, không phải `main`**. `main` lệch lớn khỏi prod (B-0054, tag `legacy-main-pre-release-20261208`): **không deploy từ `main`**. Nhánh làm việc: `cr/NNNN-<slug>` hoặc `hotfix/NNNN-<slug>`, cắt từ `stable`; push nhánh, merge vào `stable` chỉ bằng fast-forward/merge thường sau khi Lead/anh Dũng duyệt. Không force-push, không sửa lịch sử, không xóa nhánh remote khi chưa duyệt.
3. **Nhiều CR cùng service: gộp nhánh trước khi deploy (B-0064).** Nhánh feat cắt cùng điểm sẽ ghi đè `dist` của nhau khi deploy. Gộp vào một nhánh đã build/test rồi mới deploy (08/12: `cr/0013` đơn lẻ làm mất `cr/0014` trên VM 71).
4. **Bí mật/PII:** không ghi giá trị `.env`, token, mật khẩu, chuỗi kết nối vào repo, log, chat, Drive. Đọc `.env` chỉ lọc **tên** biến (`cut -d= -f1`). Không log token/`handler` (CR-0002, `redactForLog` trong `src/common/utils/log-redact.ts`). Log có số liệu khách: chỉ đếm/lọc.
5. **Changelog + REL cùng ngày trên Drive:** `changelogs/lcm/YYYY-MM.md` và `changelogs/releases/REL-YYYYMMDD-<slug>.md`. Phát hiện mới ghi `backlog/`.
6. Prod mặc định chỉ đọc. Ghi/sửa dữ liệu, restart, đổi cron/`.env`, deploy: chỉ khi có CR được duyệt.

## Kiến trúc chạy
Một codebase, một `dist/main.js`, 3 chế độ theo `APP_TYPE` (`src/main.ts`):
| APP_TYPE | Làm gì | Process pm2 prod |
|---|---|---|
| `api` (mặc định) | REST API, cổng `API_PORT` | `lcm-api` :3005, `lcm-api1` :3105, `lcm-api2` :3205 |
| `microservice` | Consumer RabbitMQ (`RABBITMQ_QUEUE`): import/export file, data-migration, import bảng MSSQL | `lcm-ms-file` (queue `lcm-file`), `lcm-ms-sync` (queue `lcm-sync`) |
| `worker` | Vòng lặp nền, `WORKER_TYPE` = `data-migration` (mặc định) \| `payment-migration` | `lcm-wrk`, `lcm-wrk:payment-migration` |
Cấu hình process: `ecosystem.config.js`. Cấu trúc: `src/modules/<domain>/` (controller, service, module, `dto/`, `entity/`), `src/common/` (base, guard, utils; code thường trong repo), `src/workers/`.

## Lệnh thường dùng
```bash
npm ci && npm run build          # nest build -> dist/ (luôn chạy trước khi coi là xong)
npm run lint                     # CHÚ Ý: có --fix trên toàn repo; chỉ lint file đã sửa: npx eslint <file> --ext .ts
npx jest --moduleNameMapper='{"^src/(.*)$":"<rootDir>/$1"}' <đường dẫn>   # test; có test cho data-handler, customer, log-redact
npm run api | ms:dev | wrk:dev   # chạy local (watch)
```
Test local: **API-only, tắt worker/cron/consumer, chỉ GET**. Cấm chạy consumer/worker local nối queue/DB prod (giành message, ghi dữ liệu). Không tạo `export-data`/`import-data` thử trên prod (ghi dữ liệu).

## Biến môi trường (chỉ TÊN; giá trị ở `.env` trên từng VM, không commit)
`NODE_ENV, APP_TYPE, API_PORT, LOGGER, WORKER_TYPE, WORKER_INTERVAL, WORKER_INTERVAL_TIME, MIGRATION_RECORDS_COUNT, MIGRATION_COLLECTION_NAMES, MONGODB_URL, MONGODB_VOICE_URL, MSSQLDB_URL, RABBITMQ_URL, RABBITMQ_QUEUE, JWT_SECRET, JWT_ALGORITHIM, JWT_EXPIRES_IN, APP_ID, APP_SECRET, APP_ROLE, SIMEDGE_APP_USER, SIMEDGE_APP_PASS, STORAGE_API_ROOT_URL, VOICE_API_ROOT_URL, VOICE_API_BASIC_AUTH`; cron khách: **`CRON_INTERNAL_KEY`** (khóa header `X-Cron-Key`, tối thiểu 16 ký tự; chưa đặt thì đường khóa tắt), tùy chọn `CUSTOMER_JOB_CHUNK`, `CUSTOMER_JOB_MAX_RSS_MB`. Tên biến trong `.env` các VM giống nhau; biến theo process (`API_PORT`, `APP_TYPE`, `WORKER_TYPE`, `RABBITMQ_QUEUE`) đặt qua `ecosystem.config.js`. `MIGRATION_COLLECTION_NAMES` khác nhau theo VM (xem dưới).

## Prod LCM (xác nhận tới 2026-12-09)
- **Bản đang chạy (2026-12-10) = commit `683e0e4`** (nhánh `cr/0002-lcm-remove-token-log`; hash dist `04bab11e9d17`, `dist/DEPLOY_INFO` trên cả 3 VM). `stable` hiện ở `9c2a585` và **thiếu CR-0002** (`683e0e4` chỉ hơn `9c2a585` đúng commit này, fast-forward được): cần fast-forward `stable` lên `683e0e4` (Lead/anh Dũng duyệt) để `stable` = prod. **Tới khi đó, mọi CR mới cắt từ `683e0e4`/`cr/0002`, không cắt từ `9c2a585`**, nếu không lần deploy sau sẽ làm mất CR-0002 (cùng kiểu sự cố B-0064).
- Thư mục `/root/apps/lcm-service` trên 3 VM (70, 71, 72), pm2 như bảng trên đều có ở cả 3 VM. **`lcm-wrk:payment-migration` CHỈ VM 72** (không có khóa; chạy 2 nơi sẽ trùng); `deploy-prod.sh` có guard không restart nó.
- `lcm-wrk` mỗi VM giữ **một nhóm collection riêng** (VM 70 `activities`, VM 71 `calls`, VM 72 `customers,contracts,references,investigations`): không sao chép cấu hình worker giữa các VM.
- Cron VM 70 lúc 00:00: `process-customer-data` (gọi `127.0.0.1:3005` kèm header `X-Cron-Key` đọc từ `.env`, CR-0013) và `lxm/utils/update-class-codes`. Job chạy nền theo lô, tự dừng khi RSS vượt `CUSTOMER_JOB_MAX_RSS_MB`; endpoint cần khóa hoặc JWT có quyền (không còn mở). Không sửa cron/`.env` khi chưa có CR.
- Tag: `prod-lcm-20261208` (bản prod mốc), `legacy-main-pre-release-20261208` (main cũ). Tag mới sau mỗi deploy lớn: `prod-lcm-YYYYMMDD` (Lead xác nhận tên và push).
- Không có `/health`: smoke dùng `GET /` các cổng 3005/3105/3205 (trả `{id,name}`).

## Deploy (chỉ khi CR được duyệt)
```bash
./deploy-prod.sh --host <ip> --branch <nhánh đang checkout>          # dry-run (mặc định): chỉ in kế hoạch, không SSH
./deploy-prod.sh --host <ip> --branch <nhánh> [--quiet] --yes         # chạy thật
./deploy-prod.sh --host <ip> --list-backups
./deploy-prod.sh --host <ip> --rollback dist.bak-<ts> --yes
```
- **`--host` và `--branch` bắt buộc**, mỗi lần một VM; cấm deploy đồng loạt. Cấu hình `DEPLOY_*` đọc từ môi trường hoặc `.env.deploy` (xem `.env.deploy.example`; không commit `.env.deploy`).
- Script kiểm: nhánh = nhánh đang checkout, cây sạch (kể cả file chưa add), `HEAD == origin/<nhánh>`, `package.json` khớp VM (khác thì dừng, phải `npm ci` tay trước), rồi build, ghi `dist/DEPLOY_INFO` (commit, nhánh, giờ, hash dist), backup `dist.bak-<ts>`, rsync `dist/`, restart theo **tên chính xác** (`lcm-ms-file lcm-api lcm-api1 lcm-api2`; `--quiet` thêm `lcm-ms-sync lcm-wrk`), verify pm2 + `GET /` có thử lại ~60 s, và kiểm `lcm-wrk:payment-migration` không đổi `restart_time`.
- **Thứ tự VM: 71 → 72 → 70** (VM 70 cuối vì có cron và thao tác tay); không deploy/restart VM 70 quanh 00:00. Kiểm giữa các VM: restart count +1, hash dist, 3 cổng, log lỗi, smoke GET chỉ đọc.
- Trước deploy: `pm2 ls`, commit/`DEPLOY_INFO` đang chạy, backup dữ liệu nếu CR ghi dữ liệu (anh Dũng xác nhận có backup Mongo; nơi/lịch: xem runbook). Rollback: bản `dist.bak` do script tạo, **không** dùng `git pull`.
- `package.json`/lock lệch giữa VM là rủi ro đã biết (runbook S2): chỉ deploy khi `package.json` không đổi, hoặc `npm ci` tay từng VM trước.
- Sau deploy: REL + changelog cùng ngày; QA (netut) đối chiếu bằng `qa-ro`.
