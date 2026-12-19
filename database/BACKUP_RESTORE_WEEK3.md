# Sao lưu và khôi phục HRFlow – Tuần 3

## Sao lưu trước migration

1. Mở `http://localhost/phpmyadmin`.
2. Chọn database `hrflow`.
3. Chọn **Export** → **Quick** → định dạng **SQL** → **Go**.
4. Lưu tệp theo ngày, ví dụ `hrflow_before_week3_2026-12-19.sql`.
5. Sao lưu thêm toàn bộ thư mục `HRFlow_Production`.

## Khôi phục khi cần

1. Không xóa bản sao lưu gốc.
2. Tạo database `hrflow_restore` hoặc chọn database thử nghiệm trống.
3. Import tệp SQL đã sao lưu vào database thử nghiệm.
4. Kiểm tra số lượng hàng ở các bảng `employees`, `users`, `attendance`, `work_schedule` và `payroll`.
5. Chỉ chuyển lại cấu hình kết nối về database cần sử dụng sau khi kiểm tra dữ liệu thành công.

## Chạy migration tuần 3–4

- Với database cũ đã có module ca/lịch: chỉ chạy `upgrade_attendance_engine_week3_4.sql`.
- Với cài đặt mới: chạy `schema.sql`, các file nâng cấp cần thiết của HRFlow (`upgrade_employee.sql`, `upgrade_security_schedule.sql`), rồi chạy `upgrade_attendance_engine_week3_4.sql`.
- Migration có kiểm tra cột/chỉ mục trước khi thêm và có thể chạy lặp lại. Không xóa database, không chạy lại `schema.sql` trên database đang có dữ liệu.

## Kiểm tra sau migration

```sql
USE hrflow;

SHOW COLUMNS FROM work_shifts;
SELECT code, name, start_time, end_time, break_start, break_end, break_minutes
FROM work_shifts
ORDER BY code;

SELECT version_code, description, applied_at
FROM hrflow_schema_migrations;
```

Ca `HC` tiêu chuẩn cần hiển thị 08:00–17:00, nghỉ 12:00–13:00, tổng nghỉ 60 phút.
