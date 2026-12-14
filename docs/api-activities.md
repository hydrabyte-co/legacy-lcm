# Hướng dẫn sử dụng API `/activities`

> Cập nhật 2026-12-15: bổ sung `orgId`/`staffCode` cho Basic auth (đã deploy prod 10.10.0.70/.71/.72).
> Service: LCM Service · Module: `src/modules/activity` · Collection MongoDB: `activities`
> Nguồn: đọc từ code (controller, service, DTO, entity, base service). Các ví dụ response là **mẫu minh hoạ dựng theo cấu trúc code**, chưa gọi thật trên môi trường nào.

## 1. Mục đích

`/activities` ghi nhận **mỗi lần nhân viên thu hồi nợ (staff) tiếp xúc/liên hệ với khách hàng hoặc người liên quan** (gọi điện, SMS, email, chat, thư, thăm hiện trường, truy vết). Dùng cho:

- **Audit trail**: lịch sử đầy đủ các tương tác theo khách hàng/hợp đồng.
- **Ghi nhận kết quả liên hệ** (result code) và **cam kết thanh toán (PTP – Promise To Pay)**: số tiền `ptpAmount`, ngày hứa `ptpDate`.
- **Theo dõi hiệu suất** nhân viên, làm nguồn cho báo cáo; đồng bộ sang khách hàng (`lastActivity`, `lastPTPActivity`, `acim`).

## 2. Thông tin chung

| Mục | Giá trị |
|---|---|
| Base URL prod | `https://api.hydrabyte.co/lcm` (qua load balancer) → `GET https://api.hydrabyte.co/lcm/activities` |
| Local | `http://localhost:<API_PORT>/activities` |
| Auth | JWT (`Authorization: Bearer <token>`) hoặc Basic auth (app credentials), qua `AuthGuard` + `RolesGuard`. Quyền theo role/permission cấu hình ở service phân quyền |
| Content-Type | `application/json` |
| Xoá | Xoá mềm (`isDeleted = true`) |

**Basic auth:** POST nhận thêm `orgId` (ưu tiên hơn header `x-hydrabyte-orgid`; không có thì dùng header) và `staffCode` trong body; PATCH nhận `staffCode` (cần header `x-hydrabyte-orgid` khớp owner của bản ghi). Với JWT các field này bị bỏ qua.

Cô lập tenant: dữ liệu được lọc theo `owner.orgId` (và `owner.userId` nếu permission yêu cầu) lấy từ permission của token. `owner` của bản ghi mới cũng được gán từ permission, **không** lấy từ client (nếu không xác định được `owner.orgId` → 400 `Owner of resource is not defined!`).

## 3. Danh sách endpoint

| Method | Path | Mô tả |
|---|---|---|
| POST | `/activities` | Tạo activity (mở cuộc liên hệ, có thể chưa có kết quả) |
| GET | `/activities` | Danh sách, phân trang, lọc, sắp xếp |
| GET | `/activities/:id` | Chi tiết theo id |
| PATCH | `/activities/:id` | Cập nhật kết quả liên hệ / PTP |
| DELETE | `/activities/:id` | Xoá mềm |

## 4. Mô hình dữ liệu

| Field | Kiểu | Ghi chú |
|---|---|---|
| `id` | string (ObjectId) | |
| `staffCode` | string ≤48 | **JWT**: server gán từ token, bỏ qua giá trị client gửi. **Basic auth**: lấy từ body (POST; PATCH để đổi) |
| `contractCode` | string ≤48 | Hợp đồng liên quan |
| `customerCode` | string ≤24 | Khách hàng |
| `type` | enum | `sms`, `call`, `email`, `chat`, `letter`, `visit`, `skip` (mặc định `call`) |
| `contactInfo` | object | Người được liên hệ: `fullname`, `phoneNumber`, `facebookId`, `zaloId`, `chatId`, `note`, `address`, quan hệ (xem lưu ý mục 8) |
| `reference` | object tự do | Dữ liệu tham chiếu (vd. id cuộc gọi, file ghi âm) |
| `resultCode` | string ≤24 | Mã kết quả liên hệ (bảng `results`). `""` = **chưa báo cáo kết quả** |
| `resultParentCode` | string ≤24 | Mã nhóm kết quả cha, phải khớp `results.parentCode` |
| `ptpDate` | date | Ngày khách hứa thanh toán |
| `ptpAmount` | number | Số tiền hứa (>0 được coi là PTP) |
| `note` | string | Ghi chú |
| `performAt` | date | Thời điểm thực hiện. **Server luôn ghi đè bằng giờ hiện tại khi tạo** |
| `createdAt`, `changedAt`, `deletedAt`, `isDeleted`, `owner`, `createdBy`, `changedBy`, `deletedBy` | | Trường hệ thống |

## 5. Nghiệp vụ

### 5.1 Tạo activity (`POST`)

Thứ tự kiểm tra trong service:

1. **Chặn khi còn activity chưa hoàn tất.** Tìm activity gần nhất có `resultCode = ""` của *cùng staff + cùng customerCode*.
   - Nếu có, **cùng `contactInfo.phoneNumber`** và request mới cũng `resultCode = ""` → **trả lại chính activity cũ** (idempotent, không tạo mới).
   - Nếu có nhưng khác điều kiện trên → `400` yêu cầu cập nhật kết quả activity cũ trước (kèm `data` là activity cũ).
2. `contractCode` phải tồn tại, chưa xoá, và `contract.customerCode == customerCode`; nếu không → `400`.
3. Nhánh theo `resultCode`:
   - **Có `resultCode` hợp lệ** (tồn tại trong `results`, chưa xoá): `result.parentCode` phải bằng `resultParentCode`, sai → `400`. Hợp lệ → lưu activity.
   - **`resultCode = ""`** (mở cuộc liên hệ, báo cáo kết quả sau): lưu activity, đồng thời cập nhật khách hàng: `acim + 1`, `lastActivity` (id, resultCode, resultParentCode, ptpAmount, ptpDate, performAt), `lastPTPActivity` (chỉ có giá trị khi `ptpAmount > 0`, ngược lại reset rỗng).
   - `resultCode` khác rỗng nhưng không tồn tại → `400 Result '<code>' is not existed!`.

Luồng thường dùng: **(1)** POST với `resultCode: ""` ngay khi bắt đầu liên hệ → **(2)** PATCH cập nhật kết quả khi xong.

### 5.2 Cập nhật (`PATCH /:id`)

- Body bắt buộc `resultCode`, `resultParentCode`, `note`, `reference`; tuỳ chọn `ptpDate`, `ptpAmount`, `staffCode` (chỉ có tác dụng với Basic auth; JWT bị bỏ). Các field khác bị loại (whitelist).
- Basic auth cần header `x-hydrabyte-orgid` khớp `owner.orgId` của bản ghi, nếu không trả `403`.
- Đặt lại `syncedAt = 0`, `queuedAt = 0` (đánh dấu cần đồng bộ lại).
- Sau khi cập nhật, ghi lại `lastActivity` / `lastPTPActivity` của khách hàng theo activity vừa sửa (`ptpAmount > 0` → là PTP, ngược lại reset).
- **Lưu ý:** PATCH **không** kiểm tra `resultCode` có tồn tại / khớp `resultParentCode` (khác với POST).

### 5.3 Danh sách (`GET`)

- Mặc định sắp xếp `performAt` giảm dần. Chỉ trả bản ghi chưa xoá, trong phạm vi owner của token.
- Query hỗ trợ:

| Param | Ý nghĩa |
|---|---|
| `pageIndex` | Trang, bắt đầu từ `0` (mặc định 0) |
| `pageSize` | Mặc định 25; ngoài khoảng 1–1000 thì về 25 |
| `sortBy` | `performAt-desc` (mặc định), `ptpDate-desc`, `not-reported` (chỉ lấy activity `resultCode = ""`) |
| `query` | Chuỗi toàn số → khớp chính xác `contactInfo.phoneNumber`; còn lại → regex (không phân biệt hoa thường) trên `contactInfo.relation.name` |
| `<field>=<value>` | Lọc bằng theo field bất kỳ, vd. `customerCode=C001`, `staffCode=NV01`, `type=call`, `contractCode=...`, `resultCode=...` |
| `<field>:$regex=<value>` | Regex không phân biệt hoa thường |
| `<field>:$gte` / `$gt` / `$lte` / `$lt` / `$in` | So sánh / danh sách (`$in` phân cách bằng dấu phẩy) |

Giá trị rỗng (`field=`) bị bỏ qua. Lưu ý các giá trị so sánh ngày truyền qua query là **chuỗi**, nên lọc theo ngày bằng `$gte/$lte` có thể không như mong đợi nếu DB lưu kiểu Date — cần thử trước khi dựa vào.

### 5.4 Xoá (`DELETE /:id`)

Xoá mềm: `isDeleted = true`, ghi `deletedAt`, `deletedBy`. Bản ghi không còn xuất hiện ở GET. **Không** cập nhật lại `lastActivity` của khách hàng.

## 6. Chi tiết endpoint & ví dụ

### 6.1 POST `/activities`

Body:

| Field | Bắt buộc | Ghi chú |
|---|---|---|
| `customerCode` | ✔ | ≤24 ký tự |
| `contractCode` | ✔ (thực tế) | Phải tồn tại và thuộc `customerCode` |
| `type` | ✔ | enum ở mục 4 |
| `contactInfo` | ✔ | object |
| `reference` | ✔ | object (có thể `{}`) |
| `resultCode`, `resultParentCode` | | Mặc định `""` |
| `note`, `ptpDate`, `ptpAmount`, `performAt` | | `performAt` bị server ghi đè |
| `staffCode` | | JWT: bị server ghi đè từ token. Basic auth: dùng giá trị trong body |
| `orgId` | | Chỉ dùng với Basic auth → `owner.orgId` của bản ghi; không gửi thì dùng header `x-hydrabyte-orgid`. JWT: bỏ qua. Không lưu thành field |

Request (mở cuộc gọi, chưa có kết quả):

```http
POST /activities
Authorization: Bearer <token>
Content-Type: application/json

{
  "customerCode": "C0001234",
  "contractCode": "HD-2024-0001",
  "type": "call",
  "contactInfo": {
    "relationCode": "spouse",
    "fullname": "Nguyen Thi B",
    "phoneNumber": "0901234567"
  },
  "reference": { "callId": "call-98765" },
  "resultCode": "",
  "resultParentCode": "",
  "note": ""
}
```

Response `201` (mẫu):

```json
{
  "id": "6580f1c2a1b2c3d4e5f60718",
  "createdAt": "2026-12-14T18:00:00.000Z",
  "changedAt": "2026-12-14T18:00:00.000Z",
  "staffCode": "NV01",
  "contractCode": "HD-2024-0001",
  "customerCode": "C0001234",
  "type": "call",
  "contactInfo": { "relationCode": "spouse", "fullname": "Nguyen Thi B", "phoneNumber": "0901234567" },
  "reference": { "callId": "call-98765" },
  "resultCode": "",
  "resultParentCode": "",
  "note": "",
  "performAt": "2026-12-14T18:00:00.000Z",
  "owner": { "orgId": "org-001", "appId": "", "userId": "" },
  "isDeleted": false
}
```

> Response thực tế là entity vừa lưu (service trả thẳng object `save`), có thể chứa thêm các trường hệ thống như `createdBy`, `changedBy`.

Request (có kết quả luôn, kèm PTP):

```json
{
  "customerCode": "C0001234",
  "contractCode": "HD-2024-0001",
  "type": "call",
  "contactInfo": { "relationCode": "client", "fullname": "Tran Van A", "phoneNumber": "0912345678" },
  "reference": {},
  "resultCode": "PTP",
  "resultParentCode": "CONTACT",
  "ptpAmount": 5000000,
  "note": "Hứa trả trước ngày 20"
}
```

Lỗi thường gặp:

| HTTP | Message | Nguyên nhân |
|---|---|---|
| 400 | `There uncompleted report on <date>, please update result before make new activity!` (kèm `data`) | Còn activity chưa có kết quả của cùng staff + khách hàng |
| 400 | `Customer '<A>' and '<B>' is not matched!` | `contractCode` thuộc khách hàng khác |
| 400 | `Contract '<...>' is not existed!` | Hợp đồng không tồn tại/đã xoá (message in nhầm `customerCode`) |
| 400 | `Result '<resultParentCode>' and '<parentCode>' is not matched!` | Sai nhóm kết quả |
| 400 | `Result '<code>' is not existed!` | `resultCode` không tồn tại |
| 400 | `Owner of resource is not defined!` | Token/permission không xác định được orgId |
| 400 | Lỗi validate DTO (mảng message) | Sai kiểu/thiếu field |
| 401/403 | | Thiếu/sai token, không đủ quyền |

### 6.2 GET `/activities`

```http
GET /activities?customerCode=C0001234&sortBy=performAt-desc&pageIndex=0&pageSize=20
```

Response `200` (mẫu):

```json
{
  "data": [
    {
      "id": "6580f1c2a1b2c3d4e5f60718",
      "staffCode": "NV01",
      "contractCode": "HD-2024-0001",
      "customerCode": "C0001234",
      "type": "call",
      "contactInfo": { "fullname": "Tran Van A", "phoneNumber": "0912345678" },
      "reference": {},
      "resultCode": "PTP",
      "resultParentCode": "CONTACT",
      "ptpAmount": 5000000,
      "ptpDate": "2026-12-20T00:00:00.000Z",
      "note": "Hứa trả trước ngày 20",
      "performAt": "2026-12-14T18:00:00.000Z",
      "isDeleted": false
    }
  ],
  "paging": { "index": 0, "size": 20, "totalPages": 1, "totalItems": 1 },
  "statistics": { "total": 0 }
}
```

(`statistics.total` hiện luôn là giá trị mặc định `0` — service không tính; dùng `paging.totalItems`.)

Ví dụ khác:

```
GET /activities?sortBy=not-reported                         # activity chưa báo cáo kết quả
GET /activities?query=0912345678                            # tìm theo SĐT liên hệ
GET /activities?staffCode=NV01&type=call&resultCode:$in=PTP,RTP
GET /activities?sortBy=ptpDate-desc&ptpAmount:$gt=0
```

### 6.3 GET `/activities/:id`

Response `200`: một object activity như phần tử `data` ở trên.
Lỗi: `404 Invalid id '<id>'` (id không phải ObjectId), `404 Resource id '<id>' not found!` (không có/đã xoá/khác owner).

### 6.4 PATCH `/activities/:id`

```http
PATCH /activities/6580f1c2a1b2c3d4e5f60718
Content-Type: application/json

{
  "resultCode": "PTP",
  "resultParentCode": "CONTACT",
  "note": "Khách hứa trả 5tr trước ngày 20",
  "reference": { "callId": "call-98765" },
  "ptpAmount": 5000000,
  "ptpDate": "2026-12-20T00:00:00.000Z"
}
```

Response `200` (mẫu): activity sau cập nhật (item đọc từ DB đã merge dữ liệu mới, kèm `syncedAt: 0`, `queuedAt: 0`, `changedAt`, `changedBy`).

```json
{
  "id": "6580f1c2a1b2c3d4e5f60718",
  "customerCode": "C0001234",
  "contractCode": "HD-2024-0001",
  "resultCode": "PTP",
  "resultParentCode": "CONTACT",
  "note": "Khách hứa trả 5tr trước ngày 20",
  "ptpAmount": 5000000,
  "ptpDate": "2026-12-20T00:00:00.000Z",
  "syncedAt": 0,
  "queuedAt": 0,
  "changedAt": "2026-12-14T18:05:00.000Z"
}
```

Lỗi: `400` validate (thiếu `resultCode`/`resultParentCode`/`note`/`reference`), `404` không tìm thấy, `403` sai owner.

### 6.5 DELETE `/activities/:id`

Response `200`:

```json
{ "id": "6580f1c2a1b2c3d4e5f60718", "deletedAt": "2026-12-14T18:10:00.000Z" }
```

## 7. Tác động sang các phần khác

- **customers**: POST (với `resultCode=""`) và PATCH ghi `lastActivity`, `lastPTPActivity`, (POST) `acim`.
- **contracts / results**: đọc để validate khi tạo.
- **Đồng bộ/báo cáo**: PATCH reset `syncedAt`/`queuedAt` để job đồng bộ lấy lại; `report`, `export-data`, `import-data`, `data-migration` cũng dùng collection `activities`.

## 8. Lưu ý / điểm cần lưu ý (phát hiện khi đọc code, chưa kiểm chứng bằng chạy thật)

1. **Quan hệ người liên hệ**: DTO tạo nhận `contactInfo.relationCode`, nhưng entity/filter `query` dùng `contactInfo.relation.{code,name}`. Service tạo không map `relationCode` → `relation`, nên bản ghi tạo qua API có thể không tìm được bằng `query` (tên quan hệ). Cần PO/FE xác nhận cách dùng.
2. **`ptpDate` khi POST**: DTO khai báo `@IsDate()` nhưng không có `@Type(() => Date)`; gửi chuỗi ISO có thể bị từ chối validate. PATCH dùng `IsDateString` và controller tự đổi sang `Date`. Nên thử trên môi trường test trước khi cho FE gửi `ptpDate` ở POST.
3. PATCH không validate `resultCode`/`resultParentCode` như POST.
4. DELETE không đồng bộ lại `lastActivity` của khách hàng.
5. Cập nhật customer ở POST là fire-and-forget (không await, không transaction) nên có thể lệch nếu lỗi.
6. Lọc ngày bằng query-string so sánh dạng chuỗi (xem 5.3).
7. Message lỗi `Contract '<...>' is not existed!` đang in `customerCode` thay vì `contractCode`.

Các điểm trên chỉ ghi nhận, chưa sửa code (ngoài phạm vi yêu cầu).
