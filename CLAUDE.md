# CLAUDE.md — legacy-lcm (LCM Service, Hoàn Kim)

Hướng dẫn cho agent/dev làm việc trong repo này. Cập nhật lần cuối: 2026-12-23 (CR-0036, DEC-0092, nuno).
Nhãn: **[XN]** = đã xác nhận (đọc code / chạy lệnh / khảo sát VM chỉ đọc, có nguồn); **[CK]** = chưa kiểm, cần xác nhận trước khi dựa vào.
Tài liệu team (sổ gốc) ở Drive `teams/04fbaec5/`; file này chỉ tóm tắt và trỏ tới đó. Mâu thuẫn ⇒ Drive (STATE, DEC, runbook `environments/runbooks/lcm.md`) thắng, báo Lead để sửa file này.

## §0. Trạng thái và ràng buộc PROD (đọc trước tiên)

- **Khách hàng duy nhất: Hoàn Kim, đang chạy PROD.** Ưu tiên: an toàn, không gián đoạn, truy vết được. Nghiệp vụ: thu hồi nợ.
- **`stable` ≠ bản đang chạy prod** [XN ssh chỉ đọc 2026-12-23 01:04]. `dist/DEPLOY_INFO` trên cả 3 VM: `commit=0d070b6e0f24…`, `branch=cr/results-code-composite-unique`, build 2026-12-22 ~09:52 (giờ VN), `dist_hash=4210ed5993d5` (đồng nhất 3 VM). Bản này = `stable` (affffbd, mã = `683e0e4`) **+ 4 commit** chưa merge vào `stable`: `1af5144` + `532b701` (activities: `orgId`/`staffCode` trong body POST/PATCH khi dùng Basic auth), `e191b4b` (tài liệu CR), `0d070b6` (results: cho phép cùng `code` dưới `parentCode` khác nhau; tìm activity theo `(code, parentCode)`). Nhánh đó có ở `origin/cr/results-code-composite-unique`. Tag `prod-lcm-20261209` (= `683e0e4`) và dòng "stable = prod" trong STATE/CLAUDE.md cũ **đã lỗi thời**. Trước khi cắt nhánh làm việc: cần Lead quyết merge/fast-forward `stable` lên `0d070b6` (hoặc nhánh khác) để `stable` = prod; **không** deploy từ `stable` hiện tại (sẽ làm MẤT 4 commit trên prod).
- **Không dùng `main`:** `main` lệch lớn khỏi prod (B-0054, ~218 file; tag `legacy-main-pre-release-20261208`). Không deploy từ `main`.
- **3 VM, thư mục `/root/apps/lcm-service`** [XN]:

  | VM | Node | pm2 (tất cả `cluster`, 1 instance) |
  |---|---|---|
  | 10.10.0.70 | v22.22.2 | `lcm-api`:3005, `lcm-api1`:3105, `lcm-api2`:3205, `lcm-ms-file`, `lcm-ms-sync`, `lcm-wrk` |
  | 10.10.0.71 | v18.18.2 | như 70 |
  | 10.10.0.72 | v18.20.8 | như 70 **+ `lcm-wrk:payment-migration`** |

  Public: `https://api.hydrabyte.co/lcm` (LB chia 9 instance). Node lệch (70 = v22) là rủi ro đã biết: build/test bằng Node 18.
- **Ràng buộc worker** [XN runbook, B-0019]: `lcm-wrk:payment-migration` **chỉ VM 72** (không khóa phân tán, chạy 2 nơi ⇒ ghi nhận thanh toán trùng). `lcm-wrk` mỗi VM một nhóm collection riêng qua `.env` (`MIGRATION_COLLECTION_NAMES`: 70 `activities`, 71 `calls`, 72 `customers,contracts,references,investigations`): không sao chép cấu hình giữa VM, không `pm2 start ecosystem.config.js` trên VM (sẽ bật cả 7 app, kể cả payment-migration). Cron 00:00 chỉ VM 70.
- **Thứ tự deploy 71 → 72 → 70**, từng VM, kiểm giữa các bước; không bao giờ cả 3 cùng lúc. **Không deploy/restart khi chưa có CR do anh Dũng duyệt** ghi rõ việc đó (§6).
- **Prod mặc định chỉ đọc.** Không đọc trực tiếp Mongo/MSSQL prod; không gọi endpoint trả dữ liệu khách (khách, hợp đồng, cuộc gọi, export) chỉ để "xem thử"; không gọi endpoint ghi (§5, §7).
- **Không gửi SMS/voice thật.** `POST /util/originate-auto-call` **gọi thoại thật** tới khách (qua Voice API). Chỉ dùng số anh Dũng cấp, trong CR có ghi.
- **Không in/log/commit/dán lên Drive hoặc chat**: giá trị `.env`, secret, token, chuỗi kết nối, mật khẩu (kể cả mật khẩu mặc định hardcode trong code, §5), PII (tên, số điện thoại, số CMND, số hợp đồng). Log có dữ liệu khách: chỉ đếm/lọc.
- **Không chạy consumer/worker local nối queue/DB prod** (giành message, ghi dữ liệu). Kiểm `.env` local trước mọi lệnh chạy app.

## §1. Mục đích và luồng chính

LCM (Loans Collection Management) quản lý thu hồi nợ: đối tác (ngân hàng) ⇒ khách hàng ⇒ hợp đồng vay ⇒ hoạt động thu hồi (activity: gọi, nhắn, kết quả) ⇒ giao dịch thanh toán; nhân viên, đội, tác vụ, báo cáo hiệu quả [XN code `src/modules`]. Chi tiết nghiệp vụ: Drive `environments/` và tài liệu `docs/` trên nhánh `main` cũ (không có trên `stable`).

Luồng (đọc code) [XN]:
1. **Import**: người dùng tạo `import-data` (file lưu ở Storage service) ⇒ `PUT /import-data/:id/process` emit `process-import-data` lên RabbitMQ ⇒ `lcm-ms-file` tải file (`STORAGE_API_ROOT_URL`), đọc Excel (`read-excel-file`), ghi Mongo.
2. **Export**: `POST /export-data` ⇒ emit `process-export-data` ⇒ `lcm-ms-file` dựng file Excel (`write-excel-file`), có đoạn gọi `VOICE_API_ROOT_URL/calls` để xuất cuộc gọi, tải lên Storage.
3. **Đồng bộ dữ liệu ngoài** (`data-migration`): `lcm-wrk` (worker `data-migration`) chọn bản ghi chưa đồng bộ (`syncedAt` rỗng/0) của các collection trong `MIGRATION_COLLECTION_NAMES`, emit `DataMigration` ⇒ `lcm-ms-sync` (queue `lcm-sync`) xử lý (`EventController`: `DataMigration`, `MSSQLTableImport`).
4. **Thanh toán**: `lcm-wrk:payment-migration` (VM 72) đọc bảng MSSQL `REPAY` (`SYNCED_AT` = 0, 10 bản ghi/lượt, DB suy từ `MSSQLDB_URL` thay `LCM`→`COLLECTION_VH`) ⇒ ghi `transactions` ⇒ `UPDATE SYNCED_AT`.
5. **Cron khách 00:00 (VM 70)**: `POST /data-handler/process-customer-data` (CR-0013) chạy nền theo lô, cập nhật `contractCodes`, `rcim`, `lastActivity`… của khách; trả 202 ngay.
6. Cuộc gọi lấy từ Mongo của Voice (`MONGODB_VOICE_URL`, db `voice`, entity `Call`, kết nối tên `voice`).

Người dùng/bên gọi: frontend LCM (JWT từ ID/IAM), Sales (Basic: `x-hydrabyte-orgid`, `x-hydrabyte-role`), Voice/Dynamic App (tạo activity bằng Basic), cron nội bộ (`X-Cron-Key`).

## §2. Kiến trúc và thư mục

NestJS 8 + TypeScript 4, TypeORM 0.3 (MongoDB, 2 kết nối: mặc định + `voice`), `mssql`, RabbitMQ (`@nestjs/microservices`), passport JWT/Basic [XN package.json]. `package.json` có `name: template-service` (sai tên, đừng dùng để định danh; B-0043). Một codebase, một `dist/main.js`, 3 chế độ theo `APP_TYPE` (`src/main.ts`) [XN]:

| APP_TYPE | Làm gì | pm2 prod |
|---|---|---|
| `api` (mặc định) | REST trên `API_PORT` (mặc định 3000), versioning URI, body ≤ 50 MB, `ValidationPipe` toàn cục | `lcm-api`/`lcm-api1`/`lcm-api2` |
| `microservice` | Consumer RMQ queue `RABBITMQ_QUEUE`, `prefetchCount 1`, ack tay, `durable:false` | `lcm-ms-file` (queue `lcm-file`), `lcm-ms-sync` (`lcm-sync`) |
| `worker` | `WORKER_TYPE` = `data-migration` (mặc định) \| `payment-migration`; bắt SIGINT/SIGTERM/SIGABRT/`uncaughtException` ⇒ `process.exit(0)` | `lcm-wrk`, `lcm-wrk:payment-migration` (chỉ 72) |

Thư mục:
- `src/modules/<domain>/` (controller, service, module, `dto/`, `entity/`, `enum/`): partner, customer, contract, result, activity, transaction, reference, investigation, performance, staff, task, team, call, import-data, export-data, data-migration, data-handler, event, utils, report.
- `src/common/`: `guards/auth` (JWT/Basic/Roles), `enums/permissions/*.ts` (bảng quyền theo service/resource/action/role), `modules/base` (BaseController/BaseService: CRUD, lọc `owner.orgId`), `utils/log-helper.ts`, `utils/log-redact.ts` (CR-0002). **Code thường trong repo, không còn là submodule.**
- `src/workers/`: `data-migration.worker.ts`, `payment-migration.worker.ts`. `src/common/workers/scheduler.worker.ts` + `modules/scheduled-task*`: có trong repo nhưng **không được `main.ts` khởi động** [XN grep].
- `ecosystem.config.js` (7 app), `deploy-prod.sh`, `.env.deploy.example`, `build-pm2.sh` + `dockerfile` + `build-container.sh` (**lịch sử, không dùng**: `build-pm2.sh` `git pull main` + build trên VM).
- `stable` **không có** `docs/`, `scripts/`, `.env.example`; `README.md` là bản mặc định của Nest. Tài liệu CR/runbook ở Drive.

## §3. Lệnh dev và kết quả thực tế

Dùng **Node 18** (như VM 71/72). Máy dev mặc định Node 22; tải Node 18.20.8 ngoài repo (không cài hệ thống).

```bash
npm ci --include=dev   # --include=dev khi shell có NODE_ENV=production
npm run build          # prebuild = rimraf dist; nest build -> dist/
npx jest --ci --maxWorkers=2 --moduleNameMapper='{"^src/(.*)$":"<rootDir>/$1"}'   # test ĐÚNG cách
npm run lint           # eslint --fix trên toàn repo (SỬA file): chỉ chạy `npx eslint <file> --ext .ts` cho file đã sửa
npm run api | ms:dev | wrk:dev | wrk-payment:dev   # chạy local (§0: kiểm .env trước)
```

Kết quả đã chạy 2026-12-23, nhánh = `stable` affffbd, Node 18.20.8, npm 10.8.2 [XN]:
- `npm ci --include=dev`: OK, 1021 gói, ~60 s; `package-lock.json` không đổi (`git status` sạch).
- `npm run build`: OK, ~15 s.
- `npm test` (đúng như ghi trong `package.json`): **2/3 suite FAIL từ trước** — `customer-search-params.spec.ts`, `data-handler.service.spec.ts`: "Cannot find module 'src/…'" (cấu hình jest thiếu `moduleNameMapper` cho alias `src/`); chỉ `log-redact.spec.ts` PASS (4 test).
- Với `--moduleNameMapper` như trên: **3/3 suite, 15/15 test PASS** (~25 s).
- `npm run test:e2e`: FAIL ("Cannot find module 'src/common/utils/log-redact' from '../src/app.controller.ts'", cùng nguyên nhân; mẫu e2e mặc định của Nest, cần Mongo thật ⇒ đừng trỏ vào prod). `npm run lint`: chưa chạy [CK] (có `--fix`).
- Bản prod `0d070b6` thêm `activity.controller.spec.ts`, `activity.service.spec.ts` (không chạy trong lần này) [CK].
- Lệnh nặng: chạy nền `nohup nice … > log 2>&1 &`, kiểm bằng lệnh ngắn.

Chỉ có 3 file spec (unit, không cần DB): `common/utils/log-redact`, `modules/customer/customer-search-params`, `modules/data-handler/data-handler.service`. Không có test cho controller, guard, worker, import/export.

## §4. Biến môi trường (CHỈ TÊN)

`stable` không có `.env.example`; `.env` bị gitignore, `.env.deploy` (chỉ cho `deploy-prod.sh`) cũng vậy (mẫu `.env.deploy.example`). Thêm biến mới ⇒ ghi vào CR/changelog và thêm tay vào `.env` từng VM.

| Tên | Ý nghĩa | Ghi chú |
|---|---|---|
| `NODE_ENV`, `LOGGER`, `LOGGER_INLINE` | môi trường, bật/kiểu log helper | |
| `APP_TYPE`, `WORKER_TYPE`, `API_PORT`, `RABBITMQ_QUEUE` | chế độ chạy | prod đặt qua `ecosystem.config.js` |
| `WORKER_INTERVAL`, `WORKER_INTERVAL_TIME`, `MIGRATION_RECORDS_COUNT`, `MIGRATION_COLLECTION_NAMES` | chu kỳ/lô/collection của worker | `MIGRATION_COLLECTION_NAMES` khác nhau theo VM (§0) |
| `MONGODB_URL`, `MONGODB_VOICE_URL`, `MSSQLDB_URL` | Mongo LCM, Mongo Voice, MSSQL | secret |
| `RABBITMQ_URL` | RabbitMQ | secret; nhiều module tự tạo client với `RABBITMQ_QUEUE` |
| `JWT_SECRET`, `JWT_ALGORITHIM`, `JWT_EXPIRES_IN` | JWT (token do ID/IAM cấp) | `ALGORITHIM` sai chính tả nhưng là tên thật |
| `APP_ID`, `APP_SECRET`, `APP_ROLE` | Basic auth giữa service | `APP_ROLE` không có trong `.env` VM |
| `SIMEDGE_APP_USER`, `SIMEDGE_APP_PASS` | Basic của app SIM Edge | **không có trong `.env` VM** ⇒ prod dùng mặc định hardcode (§5) |
| `STORAGE_API_ROOT_URL`, `VOICE_API_ROOT_URL`, `VOICE_API_BASIC_AUTH` | gọi Storage/Voice | `VOICE_API_BASIC_AUTH` không có trong `.env` VM (B-0056): `originate-auto-call` có thể không chạy được trên prod [CK] |
| `CRON_INTERNAL_KEY` | khóa header `X-Cron-Key` cho cron (≥ 16 ký tự; chưa đặt ⇒ đường khóa tắt) | **chỉ có trên VM 70** [XN] |
| `CUSTOMER_JOB_CHUNK` (mặc định 200), `CUSTOMER_JOB_MAX_RSS_MB` (mặc định 700) | job `process-customer-data` | tùy chọn |
| `DEPLOY_*` | chỉ `deploy-prod.sh` | không phải của app |

Tên biến trong `.env` 3 VM [XN 2026-12-23, chỉ tên]: `NODE_ENV APP_TYPE LOGGER WORKER_INTERVAL MIGRATION_RECORDS_COUNT MIGRATION_COLLECTION_NAMES MONGODB_URL MONGODB_VOICE_URL MSSQLDB_URL _RABBITMQ_URL RABBITMQ_URL RABBITMQ_QUEUE JWT_SECRET JWT_ALGORITHIM JWT_EXPIRES_IN APP_ID APP_SECRET STORAGE_API_ROOT_URL VOICE_API_ROOT_URL` (+ `CRON_INTERNAL_KEY` ở 70). Trên server chỉ liệt kê tên: `cut -d= -f1 .env`; không bao giờ `cat .env`.

## §5. API, guard và điểm nhạy cảm

Route = tên resource (`src/common/enums/resources/lcm.ts`): `partners`, `customers`, `contracts`, `activities`, `results`, `transactions`, `references`, `investigations`, `performance`, `staffs`, `tasks`, `teams`, `import-data`, `export-data`, `data-migration`, `data-handler`, `calls`, `util`, `report`. Smoke: `GET /` ⇒ `{id,name}` (công khai; không có `/health`, B-0054/runbook).

Guard [XN code]: `AuthGuard` = JWT (`jwt-auth`) hoặc Basic (`basic-auth`), đi cùng `RolesGuard` (tra bảng `Permissions` theo service/resource/action(tên method)/role; điều kiện `owner.orgId = {{orgId}}` được `BaseService` áp vào query). Basic hợp lệ khi (a) user/pass SIM Edge ⇒ role `simedge.client`, `orgId=''`; (b) `APP_ID/APP_SECRET` ⇒ role lấy từ header `x-hydrabyte-role` (trừ giá trị bắt đầu `uni`) hoặc `APP_ROLE`, `orgId` từ `x-hydrabyte-orgid`. Mọi controller CRUD: `POST/GET :id/GET/PATCH/DELETE` có `AuthGuard+RolesGuard` (kiểm bằng grep, không gọi thử).

| Route | Bảo vệ | Ghi chú nhạy cảm |
|---|---|---|
| `GET /`, EventPattern `event` | công khai / queue | |
| `POST /data-handler/process-customer-data` | `CronOrAuthGuard`: `X-Cron-Key` (so sánh hằng thời gian) hoặc JWT/Basic + Roles | **ghi dữ liệu khách** theo lô; `?dryRun=true` chỉ tính+log; cron VM 70 gọi `127.0.0.1:3005`; đừng chạy tay |
| `POST /data-handler/query-contacts` | Auth+Roles | trả liên hệ (PII) |
| `POST /util/update-customers`, `POST /util/originate-auto-call` | Auth+Roles | **ghi dữ liệu / gọi thoại thật** |
| `PUT /import-data/:id/process`, `POST /export-data`, `PUT /export-data/:id/process` | Auth+Roles | ghi/đọc hàng loạt qua RMQ; export chứa PII |
| `GET /report/customers-summary`, `debt-collection-by-bank`, `debt-collection-by-staff`, `tasks-summary` | Auth+Roles | số liệu tổng |
| **`GET /calls`** (danh sách cuộc gọi, Mongo Voice) | **KHÔNG guard** | `handler` rỗng ⇒ không lọc org: nguy cơ lộ cuộc gọi/số điện thoại không cần đăng nhập [XN code, chưa kiểm qua nginx; **KHÔNG thử trên prod**] |
| **`GET /teams`** (danh sách) | **KHÔNG guard** | cùng cơ chế [XN code; KHÔNG thử trên prod] |

Điểm nhạy cảm:
- **Mật khẩu mặc định SIM Edge hardcode** trong `src/common/guards/auth/basic-auth.strategy.ts` (fallback khi thiếu `SIMEDGE_APP_USER/PASS`; `.env` 3 VM không có ⇒ prod đang dùng mặc định), có trong lịch sử git. **Không chép giá trị.** Backlog: B-0112 (CR-0036). Sửa cần CR và phối hợp bên dùng.
- **`GET /calls`, `GET /teams` không guard**: B-0113 (CR-0036), mức Cao. Không tự "vá nhanh" (frontend/service khác có thể đang gọi không token; cần kiểm trước).
- **Token trong log (B-0018, CR-0002):** `export-data.service` từng `console.log` nguyên `handler` kèm `accessToken`. Đã sửa bằng `redactForLog` (`src/common/utils/log-redact.ts`; che `accessToken`, `authorization`, `password`, `secret`, `x-cron-key`, JWT/Bearer/Basic). **Mọi log mới phải đi qua `redactForLog`.** Token cũ trong log rotate của VM 72 (06/12) vẫn tồn tại, thu hồi đang hoãn (DEC-0049). `RolesGuard` còn `logInfo` `auth` (không có token) nhưng `console.log(query)` ở `query-contacts` in tham số.
- Log rất lớn (`lcm-ms-sync`, `lcm-wrk` ~0,5–0,8 GB/ngày/VM; có `console.log` debug) — B-0033; đĩa VM theo dõi ở G4.
- `GET /customers?contractCode=&lastActivityResultCode=` (CR-0014): tham số là chuỗi/danh sách, từ chối object (chống NoSQL injection). Giữ khi sửa `customer.service`.
- Đổi field/kiểu/mã lỗi API là phá contract với frontend LCM, Sales, Voice, Dynamic App ⇒ cần version mới hoặc PO duyệt.
- `main.ts`: `uncaughtException` ở worker ⇒ `process.exit(0)` ⇒ pm2 khởi động lại. Khi RabbitMQ ngắt, `lcm-wrk` thoát/restart hàng loạt (B-0094: 11/12 03:15–03:21, cả 3 VM). Chưa có CR; đừng "sửa" ngoài CR.

## §6. Deploy và rollback

Chỉ khi có CR anh Dũng duyệt (ghi rõ VM, thời điểm, có/không `--quiet`). Runbook: Drive `environments/runbooks/lcm.md`, chung `runbooks/deploy-common.md`. Script [XN `deploy-prod.sh`, đã chạy thật từ 08/12]:

```bash
./deploy-prod.sh --host <ip> --branch <nhánh đang checkout>             # dry-run (mặc định): không SSH
./deploy-prod.sh --host <ip> --branch <nhánh> [--quiet] --yes            # chạy thật, MỘT VM
./deploy-prod.sh --host <ip> --list-backups
./deploy-prod.sh --host <ip> --rollback dist.bak-<14 số> --yes
```
- `--host` và `--branch` bắt buộc; host phải trong `DEPLOY_HOSTS`. Kiểm: nhánh = nhánh đang checkout, cây sạch, `HEAD == origin/<nhánh>`, `package.json` giống VM (khác ⇒ dừng, cần `npm ci` tay trên VM trước, CR riêng). Build local, ghi `dist/DEPLOY_INFO` (commit, branch, built_at, built_by, dist_hash), backup `dist.bak-<ts>` (giữ 5; không đụng `dist.bak-202610070132` trên VM 72), `rsync dist/`, restart theo **tên chính xác** `lcm-ms-file lcm-api lcm-api1 lcm-api2` (+`--quiet`: `lcm-ms-sync lcm-wrk`), verify pm2 + `GET /` ba cổng (thử lại ~60 s), kiểm `lcm-wrk:payment-migration` không đổi `restart_time`. **Không tự rollback.**
- **Thứ tự 71 → 72 → 70** (70 cuối vì giữ cron 00:00 và thao tác tay). Script **không có guard giờ**: tự tránh **23:30–00:20** (xoay log pm2 00:00, cron 00:00 VM 70). `--quiet` (restart `lcm-wrk`/`lcm-ms-sync`) chỉ giờ thấp điểm vì mỗi worker giữ collection riêng của VM đó.
- **Nhiều CR cùng service: gộp nhánh trước khi deploy** (B-0064): mỗi lần deploy ghi đè cả `dist`; nhánh cắt riêng sẽ làm mất thay đổi của nhau (08/12: `cr/0013` đơn lẻ làm mất `cr/0014` trên VM 71; 22/12: prod là nhánh gộp `cr/results-code-composite-unique`, §0).
- Nguồn sự thật bản chạy: **`dist/DEPLOY_INFO`** (git trên VM cũ, remote GitLab, HEAD 70/71 = `60ad986`, 72 = `8c87689`: không phản ánh bản chạy). Không dùng `git pull` để rollback.
- Rollback: `--rollback dist.bak-<ts> --yes` (hoán đổi nguyên tử, giữ `dist.failed-*` 2 bản). Bản prod trước 22/12 = `dist.bak-20261222025210` (70), `…025302` (71), `…025327` (72) [XN `ls`, 2026-12-23].
- `package.json`/lock lệch giữa VM (B-0058: lock VM 72 khác 70/71): chỉ deploy khi `package.json` không đổi, hoặc `npm ci` tay từng VM trước (CR).
- Không có migration trong repo; CR ghi dữ liệu/index cần kế hoạch backup Mongo riêng (anh Dũng xác nhận có backup 08/12; nơi/lịch chưa kiểm được, B-0057).
- Sau deploy, cùng ngày: Drive `changelogs/lcm/YYYY-MM.md`, `changelogs/releases/REL-YYYYMMDD-<slug>.md`; tag `prod-lcm-YYYYMMDD` (Lead xác nhận tên và push); `stable` phải = commit đã chạy prod.

## §7. Kiểm thử và smoke an toàn

- Local: unit test (§3). Chạy API local chỉ khi `.env` trỏ Mongo/RMQ **riêng**, `APP_TYPE=api`, chỉ GET; không bật worker/consumer.
- Smoke sau deploy (từng VM, chỉ đọc) [XN runbook]: `for p in 3005 3105 3205; do curl -s -m5 localhost:$p/; done` ⇒ `{"id":"lcm-service","name":"LCM Service"}`; `pm2 ls | grep lcm`: online, `restart_time` chỉ tăng đúng 1 với app đã restart, `lcm-wrk:payment-migration` không đổi; `dist/DEPLOY_INFO` = commit CR; đếm (không chép) dòng lỗi mới trong `/root/.pm2/logs/lcm-*-error-*.log`; qua LB `curl -s https://api.hydrabyte.co/lcm/`.
- Kiểm API có xác thực: dùng tài khoản test của QA (Drive `qa/smoke-lcm-api.md`, không ghi credential) và chỉ `GET` có lọc/đếm; không chép PII.
- **Cấm khi smoke:** `POST /data-handler/process-customer-data` (kể cả `dryRun`, trừ khi CR ghi), `POST /util/*`, `/import-data|export-data … /process`, tạo `export-data`/`import-data`, PATCH/DELETE bất kỳ, `GET /calls`, `GET /teams` (nghi không guard), mọi thao tác gửi voice/SMS. Khách thật chỉ bị tác động khi anh Dũng cấp số test trong CR (B-0004).

## §8. Bẫy, bài học, việc tồn

- **`stable` ≠ prod** (§0): kiểm `DEPLOY_INFO` trước khi tin STATE/CLAUDE.md.
- `npm test` mặc định hỏng 2/3 suite (thiếu `moduleNameMapper`); sửa cấu hình jest là việc nhỏ cần CR/PR riêng, không gộp với việc khác.
- `npm run lint` có `--fix` toàn repo ⇒ tạo diff lớn; lint từng file.
- `package.json` `name: template-service`; `GET /` không có version ⇒ không định danh bản chạy bằng API (dùng `DEPLOY_INFO`).
- `RABBITMQ_QUEUE` trong `ecosystem.config.js`: `lcm-api*` đặt `lcm-file` (client emit import/export), `lcm-wrk*` đặt `lcm-sync`; đổi giá trị = đổi nơi message tới. Queue `durable:false` ⇒ restart RabbitMQ mất message chưa xử lý [CK].
- `lcm-wrk` `restart_time` cao là bình thường theo lịch sử (71 = 229, 72 = 28, 70 = 27 ngày 23/12); `lcm-api*` VM 70 = 286–328 so với ~14–20 ở VM 71/72 [XN số, chưa rõ nguyên nhân]: xem log trước khi deploy VM 70.
- Cron VM 70 là điểm đơn (SPOF) cho job khách 00:00.
- Unique `code` của `results` (CR `results-code-composite-unique`, prod): index/entity liên quan; đổi `results` cần kiểm `activity` lookup `(code, parentCode)`.
- Việc tồn (Drive `backlog/README.md`): B-0018 (token log cũ, hoãn), B-0019/B-0094 (worker, RMQ), B-0054 (`main` lệch), B-0056 (biến env code vs VM), B-0057 (backup Mongo/MSSQL), B-0058 (lock lệch), B-0060–0062 (customers/rcim/lastPaidDate), B-0064 (gộp nhánh), **mới (CR-0036): B-0112 (mật khẩu SIM Edge mặc định), B-0113 (`GET /calls`, `GET /teams` không guard), B-0114 (`stable` ≠ prod)**.
- CR/DEC liên quan: CR-0002 (bỏ token khỏi log), CR-0013/0014 (cron/tìm customers), CR-0015 (script deploy), CR-0023 (CLAUDE.md quy trình), CR-0036 (bản này); DEC-0049 (hoãn bảo mật), DEC-0076 (ủy quyền Lead), DEC-0092.

## §9. Quy tắc làm việc cho agent

1. **Trước khi làm:** đọc Drive `STATE.md`, `decisions/README.md` (DEC mới nhất), `backlog/README.md` mục LCM, `specs/change-requests/INDEX.md`, `environments/runbooks/lcm.md`. Kiểm `pwd` và `git remote -v` đúng `legacy-lcm`; lệch ⇒ dừng, báo Lead. Kiểm `dist/DEPLOY_INFO` thật trên VM (chỉ đọc) khi cần biết bản chạy.
2. **CR trước, code sau.** CR ở Drive `specs/change-requests/CR-NNNN-<slug>.md` (số do PO/Lead cấp), trạng thái **Đã duyệt** của anh Dũng. Repo giữ `docs/change-requests/CR-NNNN-<slug>/plan.md` (dòng đầu link CR Drive) khi có kế hoạch kỹ thuật. Hotfix khẩn: làm tối thiểu, báo anh Dũng ngay, bổ sung CR sau.
3. **Nhánh:** nhánh làm việc `cr/NNNN-<slug>`, `hotfix/NNNN-<slug>`, tài liệu `docs/<slug>`, cắt từ nhánh = prod (xem §0 về `stable`). Không push thẳng `stable`/`main`, không force-push, không sửa lịch sử, không xóa nhánh remote khi chưa duyệt. Merge sau review của Lead/anh Dũng.
4. **Phạm vi tối thiểu:** không refactor/lint-fix toàn repo kèm CR khác; thấy lỗi ngoài phạm vi ⇒ ghi backlog.
5. **Bí mật/PII:** không ghi giá trị `.env`, token, mật khẩu, chuỗi kết nối, PII vào repo, log, chat, Drive. Đọc `.env` chỉ lọc **tên** (`cut -d= -f1`). Log mới đi qua `redactForLog`. Lệnh in nhầm secret ⇒ báo Lead ngay (ví dụ B-0059).
6. **Chỉ ghi đúng thư mục Drive:** Dev = `changelogs/`, `environments/`, `backlog/`. Không sửa `specs/`, `STATE.md`, `decisions/` (của PO/Lead).
7. **Báo cáo có bằng chứng**, tách: đã xác nhận / giả định / rủi ro / chưa kiểm / cần quyết định; tự khai mọi thao tác ngoài chỉ định.
8. **Lệnh nặng/dài** (npm ci, jest, build): `nohup nice … > log 2>&1 &`, kiểm bằng lệnh ngắn; ghi tiến độ vào Drive sau từng bước. Không build nặng khi thiếu RAM; không chạy hai việc I/O nặng song song trên cùng server.
9. **Không đụng** hệ thống ngoài Hoàn Kim (erm, cbm, ams, PBX…) khi chưa hỏi; không sửa code/dữ liệu service khác, chỉ mô tả bằng chứng và đề xuất. Worker: MSG chỉ VM 72; mỗi loại worker Sales một VM; `lcm-wrk` mỗi VM một nhóm collection riêng; `payment-migration` chỉ VM 72.
10. Sửa file này: cần CR (tài liệu) và Lead merge.
