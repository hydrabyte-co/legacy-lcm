# 2026-12-22 results-code-composite-unique (CR-20261222)

- Commit đã deploy: `0d070b6` (nhánh `cr/results-code-composite-unique`, nền prod 683e0e4 + 532b701; KHÔNG phải main).
- Host: 10.10.0.70, .71, .72. Process restart: lcm-ms-file, lcm-api, lcm-api1, lcm-api2.
- Backup: .70 `dist.bak-20261222025210`, .71 `dist.bak-20261222025302`, .72 `dist.bak-20261222025327`.
- DB prod (làm tay, MongoDB `results`): tạo unique `uq_org_parent_code` {owner.orgId,parentCode,code}; drop unique cũ `UQ_cb56bae6a9b070ac825961f3b34` ({code}); nạp 38 mã cho org Hoàn Kim `632434849aad3a5b1ba600b7` qua POST /results (bot); xoá mềm 2 bản ghi hex `63b0ff56…ddaa`, `63b14227…f549`.
- Kiểm tra: GET /results = 38 (8 cha/30 con, 0 trùng); pm2 online, 3 cổng OK trên 3 host; GET activities/customers/contracts/export-data 200. Chưa tạo activity thật trên prod để thử tổ hợp mã trùng (đã test local).
- Rollback code: `./deploy-prod.sh --host <ip> --rollback <backup> --yes`. Rollback index: chỉ tạo lại unique {code} nếu không còn code trùng (hiện có 10 code trùng -> phải xoá/soft-delete mã trùng trước). Hoàn tác xoá mềm: `$set isDeleted:false` trên 2 _id.
- Lưu ý: nạp lần 1 dừng ở 18/38 do unique cũ chưa drop; đã xử lý rồi nạp tiếp.
- Còn tồn: port CR sang main; `GET /activities` 6,9s và `/customers` 2,6s (cùng nguyên nhân quét nhiều bản ghi isDeleted, chưa xử lý); 4 export `todo` cũ; log chứa token ngày 15/12; đổi mật khẩu bot.
