# 2026-12-16 activity-staff-on-prod-base (+ sự cố 2026-12-15)

## Sự cố 2026-12-15 (deploy nhầm `main`)
- 03:20 deploy `main` (a630f02, sau đó bc86d1d/babad3f) lên .70/.71/.72. Bản prod trước đó (`683e0e4`, gộp cr/0002, 0013, 0014, 0015 trên `stable`) KHÔNG nằm trong lịch sử `main` (lệch 44 commit / 151 file).
- Hậu quả: (1) .70 crash loop `metatype is not a constructor` (10 controller import AuthGuard từ @nestjs/passport); (2) `main` thiếu `redactForLog` nên token bị ghi vào log; (3) export-data kẹt `todo` (4 request: 6b209ec5, 6b20a0c3, 6b20a0f7, 6b20bd5b) — API crash sau emit, nguyên nhân chi tiết CHƯA xác định.
- 11:19 rollback cả 3 host về `683e0e4`.
- Cửa sổ 03:20-11:19: log pm2 có thể chứa JWT nguyên văn; CHƯA dọn log, CHƯA thu hồi token (chờ quyết định).

## Deploy 2026-12-16
- Nhánh `hotfix/activity-staff-on-prod` = 683e0e4 + hotfix orgId/staffCode (Basic auth) cho POST/PATCH /activities. Commit `532b701`.
- Host: .70 (backup dist.bak-20261215173828), .71 (dist.bak-20261215174004), .72 (dist.bak-20261215174028) — bản cũ 683e0e4.
- Process restart: lcm-ms-file, lcm-api, lcm-api1, lcm-api2. Không động lcm-ms-sync, lcm-wrk, lcm-wrk:payment-migration.
- Kiểm tra: pm2 online, 3005/3105/3205 OK trên 3 host; smoke test bằng tài khoản bot: GET customers/contracts/activities/export-data 200; POST /export-data (1 ngày) -> done sau 8s, có fileId; 12 GET /activities qua LB đều 200.
- Chưa test trên prod: POST/PATCH /activities bằng Basic auth (chỉ test local + unit test).
- Rollback: `./deploy-prod.sh --host <ip> --rollback <backup> --yes`.
- Bước tay: không.

## Còn tồn
- 4 export `todo` chưa chạy lại; log chứa token chưa xử lý; nguyên nhân crash emit trên `main` chưa điều tra; đưa các thay đổi của `main` lên prod cần CR riêng sau khi đối chiếu nền; CR role Basic auth; đổi mật khẩu tài khoản bot.
