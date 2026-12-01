-- HRFlow: BẢO TOÀN DỮ LIỆU HIỆN CÓ, chỉ nâng cấp cấu trúc.
-- Vào phpMyAdmin > chọn database hrflow > Import file này (chạy 1 lần).
USE hrflow;

-- Ảnh chụp bảng lương để không bị tính lại sau khi đã duyệt hoặc trả.
-- Chạy lại file vẫn an toàn vì mỗi ALTER kiểm tra cột tồn tại trước.
SET @sql := IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payroll' AND COLUMN_NAME='locked_at')=0,
 'ALTER TABLE payroll ADD COLUMN locked_at DATETIME NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payroll' AND COLUMN_NAME='locked_by')=0,
 'ALTER TABLE payroll ADD COLUMN locked_by INT NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payroll' AND COLUMN_NAME='locked_regular_minutes')=0,
 'ALTER TABLE payroll ADD COLUMN locked_regular_minutes INT NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payroll' AND COLUMN_NAME='locked_regular_pay')=0,
 'ALTER TABLE payroll ADD COLUMN locked_regular_pay DECIMAL(15,2) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payroll' AND COLUMN_NAME='locked_overtime_minutes')=0,
 'ALTER TABLE payroll ADD COLUMN locked_overtime_minutes INT NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF((SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payroll' AND COLUMN_NAME='locked_overtime_pay')=0,
 'ALTER TABLE payroll ADD COLUMN locked_overtime_pay DECIMAL(15,2) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Với kỳ đã duyệt/đã trả ở phiên bản cũ: giữ NGUYÊN số thực lĩnh đã lưu.
-- Các cột giờ cũ không có lịch sử ảnh chụp, sẽ để 0, tránh suy đoán lại.
UPDATE payroll SET locked_at = NOW() WHERE status IN ('approved','paid') AND locked_at IS NULL;

CREATE TABLE IF NOT EXISTS payroll_audit (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    payroll_id INT NOT NULL,
    actor_id INT NULL,
    action_name VARCHAR(30) NOT NULL,
    old_status VARCHAR(30) NOT NULL,
    note VARCHAR(500) NOT NULL,
    old_snapshot LONGTEXT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_payroll_audit (payroll_id, created_at),
    CONSTRAINT fk_payroll_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS attendance_audit (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    attendance_id INT NULL,
    old_employee_id INT NULL,
    new_employee_id INT NULL,
    old_data LONGTEXT NOT NULL,
    new_data LONGTEXT NOT NULL,
    reason VARCHAR(500) NOT NULL,
    changed_by INT NULL,
    changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_attendance_audit_old (old_employee_id, changed_at),
    KEY idx_attendance_audit_new (new_employee_id, changed_at),
    CONSTRAINT fk_attendance_audit_actor FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Danh sách ca: giai đoạn này chỉ hỗ trợ ca trong ngày (không qua nửa đêm).
CREATE TABLE IF NOT EXISTS work_shifts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(30) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    break_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS work_schedule (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    employee_id INT NOT NULL,
    work_date DATE NOT NULL,
    shift_id INT NOT NULL,
    note VARCHAR(255) NULL,
    assigned_by INT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_schedule_employee_day (employee_id, work_date),
    KEY idx_schedule_month (work_date),
    CONSTRAINT fk_schedule_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    CONSTRAINT fk_schedule_shift FOREIGN KEY (shift_id) REFERENCES work_shifts(id),
    CONSTRAINT fk_schedule_actor FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO work_shifts (code, name, start_time, end_time, break_minutes)
SELECT 'HC', 'Hành chính 08:00–17:00', '08:00:00', '17:00:00', 60
WHERE NOT EXISTS (SELECT 1 FROM work_shifts WHERE code='HC');
