-- ============================================================================
-- HRFlow - NÂNG CẤP BỘ TÍNH GIỜ CÔNG THEO CA (TUẦN 3-4)
-- Mục tiêu: bổ sung khung nghỉ cụ thể cho từng ca; bảo toàn dữ liệu hiện có.
-- Có thể chạy lặp lại: các cột/bảng/chỉ mục đều được kiểm tra trước khi thêm.
-- Cách chạy: chọn database hrflow trong phpMyAdmin rồi Import file này.
-- ============================================================================

USE hrflow;

-- 1. Bảng ghi nhận phiên bản cấu trúc database đã áp dụng.
CREATE TABLE IF NOT EXISTS hrflow_schema_migrations (
    version_code VARCHAR(80) NOT NULL PRIMARY KEY,
    description VARCHAR(255) NOT NULL,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. Lưu mốc bắt đầu/kết thúc nghỉ giữa ca, không chỉ lưu tổng số phút nghỉ.
SET @column_exists := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'work_shifts' AND COLUMN_NAME = 'break_start'
);
SET @migration_sql := IF(@column_exists = 0,
    'ALTER TABLE work_shifts ADD COLUMN break_start TIME NULL AFTER end_time',
    'SELECT 1');
PREPARE hrflow_stmt FROM @migration_sql;
EXECUTE hrflow_stmt;
DEALLOCATE PREPARE hrflow_stmt;

SET @column_exists := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'work_shifts' AND COLUMN_NAME = 'break_end'
);
SET @migration_sql := IF(@column_exists = 0,
    'ALTER TABLE work_shifts ADD COLUMN break_end TIME NULL AFTER break_start',
    'SELECT 1');
PREPARE hrflow_stmt FROM @migration_sql;
EXECUTE hrflow_stmt;
DEALLOCATE PREPARE hrflow_stmt;

-- 3. Bổ sung chỉ mục phục vụ tra cứu nhân viên/ngày theo một ca cụ thể.
SET @index_exists := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'work_schedule'
      AND INDEX_NAME = 'idx_work_schedule_shift_date'
);
SET @migration_sql := IF(@index_exists = 0,
    'CREATE INDEX idx_work_schedule_shift_date ON work_schedule (shift_id, work_date, employee_id)',
    'SELECT 1');
PREPARE hrflow_stmt FROM @migration_sql;
EXECUTE hrflow_stmt;
DEALLOCATE PREPARE hrflow_stmt;

-- 4. Chuẩn hóa ca hành chính có sẵn. Không thay đổi các ca khác vì không thể
--    suy đoán giờ nghỉ thực tế của chúng; các ca khác phải được cấu hình trong UI.
UPDATE work_shifts
SET break_start = '12:00:00',
    break_end = '13:00:00',
    break_minutes = 60
WHERE code = 'HC'
  AND start_time = '08:00:00'
  AND end_time = '17:00:00'
  AND break_minutes = 60
  AND break_start IS NULL
  AND break_end IS NULL;

-- Nếu chưa có ca hành chính mặc định thì tạo ca chuẩn để sử dụng khi phân lịch.
INSERT INTO work_shifts
    (code, name, start_time, end_time, break_start, break_end, break_minutes, active)
SELECT
    'HC', 'Hành chính 08:00-17:00', '08:00:00', '17:00:00',
    '12:00:00', '13:00:00', 60, 1
WHERE NOT EXISTS (SELECT 1 FROM work_shifts WHERE code = 'HC');

-- 5. Ghi nhận phiên bản migration. Dùng INSERT IGNORE để có thể chạy lại file.
INSERT IGNORE INTO hrflow_schema_migrations (version_code, description)
VALUES ('2026_12_attendance_engine_week3_4',
        'Bổ sung khung nghỉ ca và bộ tính giờ công theo ca trong ngày');

SELECT 'HRFlow attendance engine migration completed.' AS message;
