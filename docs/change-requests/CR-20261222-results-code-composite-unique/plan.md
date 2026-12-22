# Plan: CR-20261222-results-code-composite-unique

## Phân tích ảnh hưởng
- Code: `result.entity.ts` (bỏ `unique` ở `code`, thêm `@Index(['owner.orgId','parentCode','code'],{unique:true})`), `activity.service.ts` (findOne theo code+parentCode). Rà `grep` mọi chỗ tra `results` theo `code` (report, import-data, data-handler): chưa thấy chỗ nào khác dùng collection `results`; sẽ xác nhận lại khi code.
- DB prod (schema `results`): `synchronize: false` nên index phải tạo tay. Collection 2 doc -> khoá/thời gian không đáng kể. Code cũ (không đổi tra cứu) vẫn chạy được với index mới; deploy index TRƯỚC hay SAU code đều an toàn (xem thứ tự bước).
- Chung với service khác: chưa biết service nào khác đọc `lcm.results` (cần PO xác nhận). Contract API không đổi.
- Bên bị ảnh hưởng: FE chọn kết quả liên hệ (sẽ thấy danh sách mã), import-data/báo cáo (dùng resultParentCode, không đổi).

## Các bước
1. (local) Worktree từ prod-base; sửa entity + activity.service; thêm unit test (cùng code khác parent; sai parent -> 400).
2. (local) mongod tạm: chạy API, tạo index mới, nạp 38 bản ghi bằng script POST, kiểm tra GET + POST /activities các tổ hợp.
3. build + test pass; push nhánh.
4. **[cần duyệt riêng] DB prod:** tạo index `{owner.orgId:1,parentCode:1,code:1}` unique tên `uq_org_parent_code`; sau khi nạp xong mới drop `code_1` unique (hoặc drop trước khi nạp, vì 2 doc cũ không trùng). Lệnh + kết quả ghi vào change log.
5. **[cần duyệt] Deploy** nhánh CR lần lượt .70 -> .71 -> .72 (restart lcm-ms-file, lcm-api, lcm-api1, lcm-api2), smoke test bằng tài khoản bot.
6. **[cần duyệt] Nạp dữ liệu prod:** POST /lcm/results bằng JWT bot (owner tự lấy từ token), cha trước con sau; ghi lại danh sách `_id` tạo ra.
7. **[cần duyệt] Xoá mềm 2 doc hex** (không owner nên API không chạm được): `updateMany({_id in [...]}, {$set:{isDeleted:true,deletedAt:now}})`, ghi `_id` để hoàn tác.
8. Kiểm tra tiêu chí chấp nhận; change log; cập nhật trạng thái Deployed.

## Checklist test
- [ ] build; [ ] jest activity + result (có --moduleNameMapper); [ ] local: GET results=38; [ ] local: CSO/CTR ok, CSO/KTT ok, CSO/PTP 400; [ ] prod sau deploy: như trên + GET /activities, /customers 200.

## Bước tay khi deploy
- Index DB (bước 4) làm tay trên MongoDB prod; không đổi package.json/.env/ecosystem.

## Rollback
- Code: `deploy-prod.sh --host <ip> --rollback dist.bak-<ts> --yes` (bản trước = 532b701).
- Index: tạo lại unique `{code:1}` chỉ khi không có code trùng (sau rollback code cũ cần unique-code hoặc không nạp mã trùng); drop `uq_org_parent_code` sau cùng.
- Dữ liệu: xoá/soft-delete các `_id` đã nạp; hoàn tác xoá mềm bằng `$set isDeleted:false` trên 2 `_id` hex.
- Lưu ý: nếu rollback code cũ khi đã nạp mã trùng, activity cho các tổ hợp trùng sẽ lại bị 400 (không mất dữ liệu).

## Rủi ro
- Nền deploy không phải main (lệch 44 commit); CR này cần port sang main sau.
- Chưa biết service ngoài LCM đọc `results`; chưa biết FE dùng `isSelectable`/`isActive` thế nào (giả định ở requirement).
- Nạp trực tiếp vào prod: dùng API nên có validate, nhưng thêm dữ liệu vẫn khó hoàn tác sạch nếu đã có activity dùng mã.

## Kết quả test local (2026-12-22)
- Build pass; jest activity 7/7 pass (có --moduleNameMapper).
- Phát hiện: `@Index` với path lồng `owner.orgId` làm TypeORM báo lỗi và app KHÔNG khởi động -> đã bỏ decorator, index tạo tay (comment trong entity).
- mongod tạm: unique cũ `code` báo dup (11000) với CSO/CTR + CSO/KTT; sau khi drop `code_1` và tạo `uq_org_parent_code` nạp 38/38 qua POST /results (0 lỗi). GET /results: 38 (8 cha, 30 con), 0 trùng (parent, code); isSelectable cha=false, con=true.
- POST /activities: CSO/CTR, CSO/KTT, GDN/NPTP, DT2/DT2 -> 201; CSO/PTP -> 400 "not matched"; ZZZ/CTR -> 400 "not existed".
- `load_results.py` trong thư mục này là script nạp dùng ở local (Basic auth + header); bản prod dùng JWT bot (sẽ sửa phần auth, không lưu mật khẩu).

## Kết quả triển khai prod (2026-12-22)
- Index mới `uq_org_parent_code` {owner.orgId,parentCode,code} tạo trước; deploy 0d070b6 lần lượt .70/.71/.72 (backup: .70 dist.bak-20261222025210, .71 dist.bak-20261222025302, .72 dist.bak-20261222025327).
- Nạp lần 1 dừng ở 18/38: `DT2` con vấp unique cũ `UQ_cb56bae6a9b070ac825961f3b34` (tên thật trên prod, không phải `code_1`). Đã drop index cũ, nạp tiếp 20 bản ghi còn lại. Bài học: drop unique cũ TRƯỚC khi nạp.
- Kết quả: GET /results = 38 (8 cha, 30 con), 0 trùng, orgId Hoàn Kim, index 0..37.
- Xoá mềm 2 bản ghi hex (`63b0ff56cd2b035cd9cbddaa`, `63b1422743fba9602250f549`); hoàn tác: `$set isDeleted:false`.
- Danh sách _id đã tạo: `/var/lib/xrt/agents/nuno-a06b58/results_loaded_ids.json` (ngoài repo).
