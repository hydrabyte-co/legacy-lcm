# 2026-12-15 activity-basic-auth-staff (+ authguard-import fix)

- Commit đã deploy: `bc86d1d` (main). Trước đó prod chạy `683e0e4` (nhánh cr/0002-lcm-remove-token-log, không nằm trong lịch sử main).
- Nội dung:
  - hotfix/activity-basic-auth-staff: POST /activities nhận `orgId`, `staffCode`; PATCH nhận `staffCode` khi auth basic. JWT: bỏ qua.
  - hotfix/authguard-import: 10 controller import `AuthGuard` từ `@nestjs/passport` (factory, không phải class) -> Nest crash `metatype is not a constructor` khi khởi động. Đổi sang `src/common/guards/auth/auth.guard`.
- Host đã deploy: 10.10.0.70 (đợt 1, `a630f02` crash loop -> đã deploy `bc86d1d`, OK). **10.10.0.71, 10.10.0.72 chưa deploy** (vẫn `683e0e4`).
- Process restart: lcm-ms-file, lcm-api, lcm-api1, lcm-api2 (10.10.0.70). lcm-ms-sync, lcm-wrk chưa restart.
- Backup (10.10.0.70): `dist.bak-20261214200427` (bản 683e0e4), `dist.bak-20261214201941` (bản a630f02 lỗi).
- Kiểm tra: pm2 online, :3005/:3105/:3205 OK, public 200; local (mongod tạm) POST/PATCH basic auth đúng.
- Rollback: `./deploy-prod.sh --host 10.10.0.70 --rollback dist.bak-20261214200427`
- Bước tay: không (swagger 5.2.1 đã có sẵn trên host).
- Lưu ý: main lệch 151 file so với bản prod cũ; mới chỉ chạy thử boot API local, chưa soak trên prod.
