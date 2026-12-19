# Checklist kiểm thử tích hợp XAMPP – Tuần 3–4

> Checklist này cần được chạy trên máy có Apache, PHP và MySQL thực tế sau khi import migration. Kiểm thử đơn vị PHP CLI không thay thế kiểm thử tích hợp database.

| STT | Vai trò | Thao tác | Kết quả mong đợi |
|---:|---|---|---|
| 1 | Admin/HR | Mở danh mục ca | Hiển thị giờ bắt đầu/kết thúc và khoảng nghỉ |
| 2 | Admin/HR | Tạo ca 08:00–17:00, nghỉ 12:00–13:00 | Lưu thành công, break_minutes = 60 |
| 3 | Admin/HR | Tạo ca có giờ kết thúc nhỏ hơn giờ bắt đầu | API trả 422, không lưu dữ liệu |
| 4 | Admin/HR | Chỉ nhập một mốc nghỉ | API trả 422 |
| 5 | Admin/HR | Nhập khoảng nghỉ nằm ngoài ca | API trả 422 |
| 6 | Admin/HR/Manager | Phân ca hợp lệ | Lịch được lưu; nếu có attendance, kỳ Nháp được đồng bộ |
| 7 | Manager | Phân ca cho nhân viên ngoài phòng ban | API từ chối 403 |
| 8 | Employee | Chấm công theo ca được phân | Trạng thái đến/về so với giờ ca, không mặc định 08:00/17:00 |
| 9 | Admin/Manager | Thêm bản ghi chấm công 08:30–17:00 theo ca HC | 450 phút công thường, đi muộn 30 phút |
| 10 | Admin/Manager | Sửa 08:00–16:30 theo ca HC | 450 phút công thường, về sớm 30 phút |
| 11 | Admin/Manager | Sửa giờ ra thành 18:00 theo ca HC | 480 phút công thường + 60 phút tăng ca |
| 12 | Admin/HR | Sửa giờ nghỉ ca đang được phân | Kỳ Nháp liên quan được tính lại |
| 13 | Admin/HR | Đổi khoảng nghỉ ca | Kỳ lương Nháp được đồng bộ; kỳ khóa giữ nguyên |
| 14 | Employee | Xem cổng cá nhân | Chỉ thấy ca/chấm công của mình |
| 15 | Manager | Xem chấm công theo tháng | Chỉ thấy nhân viên thuộc phòng ban của Manager |
| 16 | Admin/HR | Xuất Excel chấm công | File có cột ca áp dụng và giờ làm thường |
| 17 | Admin/HR | Kiểm tra kỳ payroll draft | Giờ/tiền dựa trên chấm công và ca đã phân |
| 18 | Admin/HR | Kiểm tra payroll approved/paid | Số tiền đã khóa không bị ghi đè |

Ghi lại kết quả, ảnh chụp Network/API và dữ liệu SQL đối chiếu khi chạy thực tế.
