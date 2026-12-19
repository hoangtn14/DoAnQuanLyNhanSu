# Thiết kế cơ sở dữ liệu HRFlow – Tuần 3

## 1. Phạm vi thiết kế

Tuần 3 kế thừa các bảng nhân sự và bảng nghiệp vụ đã có trong HRFlow; không tạo lại dữ liệu nhân viên hoặc tài khoản. Phần được chuẩn hóa là mối liên hệ giữa nhân viên, lịch phân ca, ca làm, chấm công và kỳ lương.

## 2. Các bảng liên quan và vai trò

| Bảng | Khóa/quan hệ chính | Vai trò trong xử lý công |
|---|---|---|
| `employees` | `id` PK; `department_id` FK | Hồ sơ nhân viên, phòng ban |
| `work_shifts` | `id` PK; `code` UNIQUE | Ca chuẩn, giờ bắt đầu/kết thúc, khung nghỉ |
| `work_schedule` | `id` PK; `employee_id` FK; `shift_id` FK; UNIQUE (`employee_id`,`work_date`) | Gán một ca cho nhân viên trong một ngày |
| `attendance` | `id` PK; `employee_id` FK; UNIQUE (`employee_id`,`work_date`) | Thời điểm vào/ra và trạng thái ngày |
| `attendance_audit` | `attendance_id`; `changed_by` FK | Lưu dấu vết sửa chấm công đã có từ giai đoạn TTDN |
| `payroll` | `id` PK; UNIQUE (`employee_id`,`pay_month`) | Lưu kỳ lương; chỉ kỳ Nháp được đồng bộ tự động |
| `payroll_audit` | `payroll_id`; `actor_id` FK | Nhật ký duyệt/mở khóa kỳ lương |
| `hrflow_schema_migrations` | `version_code` PK | Ghi nhận phiên bản migration đã áp dụng |

## 3. Bổ sung cho bảng `work_shifts`

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `start_time` | TIME | Giờ bắt đầu ca |
| `end_time` | TIME | Giờ kết thúc ca |
| `break_start` | TIME NULL | Bắt đầu khoảng nghỉ |
| `break_end` | TIME NULL | Kết thúc khoảng nghỉ |
| `break_minutes` | SMALLINT UNSIGNED | Tổng số phút nghỉ, được tính từ hai mốc nghỉ |
| `active` | TINYINT(1) | Trạng thái sử dụng ca |

Việc lưu hai mốc nghỉ cụ thể giúp bộ tính công trừ đúng phần thời gian nhân viên thực sự nằm trong khoảng nghỉ. Chỉ lưu `break_minutes` là chưa đủ để biết nghỉ xảy ra lúc nào.

## 4. Quan hệ dữ liệu

```text
DEPARTMENTS 1 ─── n EMPLOYEES
EMPLOYEES   1 ─── n WORK_SCHEDULE n ─── 1 WORK_SHIFTS
EMPLOYEES   1 ─── n ATTENDANCE
EMPLOYEES   1 ─── n PAYROLL
ATTENDANCE  1 ─── n ATTENDANCE_AUDIT (theo lịch sử thay đổi)
PAYROLL     1 ─── n PAYROLL_AUDIT
```

`work_schedule` là lịch kế hoạch. `attendance` lưu mốc giờ thực tế. Bộ tính công lấy ca theo cặp `employee_id + work_date`; nếu ngày chưa có lịch phân ca thì sử dụng ca hành chính mặc định 08:00–17:00, nghỉ 12:00–13:00.

## 5. Luồng dữ liệu tính công

1. Truy vấn bản ghi `attendance` theo nhân viên/ngày.
2. Tìm bản ghi `work_schedule` cùng nhân viên và ngày.
3. Nếu tìm thấy, lấy cấu hình từ `work_shifts`; nếu không, dùng ca hành chính mặc định.
4. Gọi `api/attendance_engine.php` để tính số phút công thường, phút tăng ca và trạng thái đến/về.
5. `monthlyHourlySummary()` cộng số phút từng ngày trong tháng.
6. Bảng lương Nháp tính lại từ tổng phút; bảng lương đã duyệt/đã trả giữ nguyên ảnh chụp đã khóa.

## 6. Chỉ mục và ràng buộc

- `work_schedule` có UNIQUE (`employee_id`, `work_date`) để không phân hai ca cùng ngày cho một nhân viên.
- `attendance` có UNIQUE (`employee_id`, `work_date`) để không tạo hai bản ghi công trong cùng ngày.
- Migration tuần 3 thêm `idx_work_schedule_shift_date` để tìm nhanh lịch theo ca và ngày khi cập nhật cấu hình ca.
- API kiểm tra ca cùng ngày, thời gian nghỉ nằm trong ca và hai mốc nghỉ phải được nhập cùng nhau.

## 7. Giới hạn thiết kế tuần 3–4

Bộ xử lý hiện tại chỉ hỗ trợ ca trong cùng ngày. Ca qua 00:00, nhiều khoảng nghỉ trong một ca và lịch sử phiên bản cấu hình ca được để sang các tuần tiếp theo; không suy đoán giờ nghỉ của ca cũ nếu dữ liệu không có.
