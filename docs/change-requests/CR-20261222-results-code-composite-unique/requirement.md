# CR-20261222-results-code-composite-unique: Nạp bộ mã kết quả liên hệ (results) cho Hoàn Kim

- **Trạng thái:** Deployed (2026-12-22, commit 0d070b6; chưa merge vào main)
- **Người yêu cầu:** tonyh@hydrabyte.co
- **Ngày tạo:** 2026-12-22
- **Nhánh:** `cr/results-code-composite-unique` (nền: prod `683e0e4` + hotfix `532b701`, KHÔNG phải `main`)

## Bối cảnh
- Prod: collection `results` chỉ có 2 bản ghi cũ (code = chuỗi hex 64 ký tự, không owner), nên `GET /lcm/results` trả rỗng.
- Bộ mã nghiệp vụ mới: 38 dòng = 8 nhóm cha (CTR, DT2, KTT, NPTP, PTP, SMS, ATC, UTC) + 30 mã con. Chỉ 28 `code` khác nhau; 10 `code` lặp (CSO, IGN, GDN, HGL, HUP, INC dưới 2 nhóm; DT2, KTT, SMS, ATC vừa là cha vừa là con).
- Unique index toàn cục trên `results.code` và `ActivityService.createOne` tìm `findOne({code})` rồi so `parentCode` -> không nạp/dùng được đủ bộ mã.

## Yêu cầu
- [ ] Thay unique index `code` bằng unique tổ hợp `owner.orgId + parentCode + code` (entity + index prod).
- [ ] `ActivityService.createOne` tra mã kết quả theo `{code, parentCode}` (parentCode = `resultParentCode` client gửi).
- [ ] Nạp 38 bản ghi cho org Hoàn Kim (`632434849aad3a5b1ba600b7`): `isActive=true`; `isSelectable=false` cho nhóm cha, `true` cho mã con; `index` theo thứ tự file; `note` = tên.
- [ ] Xoá mềm 2 bản ghi hex cũ.

## Ngoài phạm vi
- Nạp cho org khác; sửa dữ liệu activity cũ; deploy `main`; các thay đổi khác của `main`.

## Tiêu chí chấp nhận
- `GET /lcm/results?pageSize=1000` (bot, org Hoàn Kim): totalItems = 38 (8 cha, 30 con), không trùng (parentCode, code).
- POST /activities với `resultCode=CSO, resultParentCode=CTR` và `CSO/KTT` đều qua; `CSO/PTP` -> 400 not matched.
- POST /activities cũ (resultCode='' ) vẫn hoạt động; build + test pass.

## Ghi chú thảo luận
- Chốt 2026-12-22: phương án A; org Hoàn Kim; isActive/isSelectable như trên; xoá mềm 2 bản ghi hex.
