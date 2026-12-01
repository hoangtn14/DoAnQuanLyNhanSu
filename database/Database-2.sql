-- ============================================================================
-- HRFlow - Nâng cấp database cũ
-- Chạy khi đã có database hrflow trước đó.
-- Không xóa dữ liệu hiện có.
-- ============================================================================
USE hrflow;

-- 1) Bổ sung liên kết users.employee_id -------------------------------------------------------
SET @col_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND COLUMN_NAME = 'employee_id'
);

SET @col_sql := IF(
    @col_exists = 0,
    'ALTER TABLE users ADD COLUMN employee_id INT NULL AFTER role',
    'SELECT 1'
);
PREPARE stmt FROM @col_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2) Chỉ mục tra cứu -----------------------------------------------------------------
SET @idx_users_employee := (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_employee'
);
SET @idx_sql := IF(@idx_users_employee = 0,
    'ALTER TABLE users ADD INDEX idx_users_employee (employee_id)',
    'SELECT 1');
PREPARE stmt FROM @idx_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_attendance_date := (
    SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance' AND INDEX_NAME = 'idx_attendance_date'
);
SET @idx_sql := IF(@idx_attendance_date = 0,
    'ALTER TABLE attendance ADD INDEX idx_attendance_date (work_date)',
    'SELECT 1');
PREPARE stmt FROM @idx_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3) Nhân viên demo + tài khoản demo ----------------------------------------
INSERT INTO employees
    (code, full_name, gender, phone, email, department_id, position, start_date, base_salary, status)
SELECT
    'EMP001', 'Nguyễn Văn Nhân Viên', 'Nam', '0900000001', 'employee@hrflow.local',
    (SELECT id FROM departments WHERE code = 'IT' LIMIT 1), 'Nhân viên', CURDATE(), 10000000, 'active'
WHERE NOT EXISTS (SELECT 1 FROM employees WHERE code = 'EMP001');

INSERT INTO users (username, password_hash, full_name, role, employee_id, active)
SELECT
    'employee',
    '$2y$12$p/P1yUESFSppyNH.I2nO0uLO7rVdiKBSZ8cKjcIGxPHJBTqYHxus.',
    'Nguyễn Văn Nhân Viên',
    'employee',
    (SELECT id FROM employees WHERE code = 'EMP001' LIMIT 1),
    1
WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = 'employee');

UPDATE users
SET role = 'employee',
    employee_id = (SELECT id FROM employees WHERE code = 'EMP001' LIMIT 1),
    active = 1,
    full_name = 'Nguyễn Văn Nhân Viên'
WHERE username = 'employee';

-- 4) Khóa ngoại nếu cơ sở dữ liệu cũ chưa có ---------------------------------------------
SET @fk_exists := (
    SELECT COUNT(*)
    FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND CONSTRAINT_NAME = 'fk_users_employee'
);
SET @fk_sql := IF(
    @fk_exists = 0,
    'ALTER TABLE users ADD CONSTRAINT fk_users_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL',
    'SELECT 1'
);
PREPARE stmt FROM @fk_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SELECT 'HRFlow upgrade hoàn tất.' AS message;
SELECT id, username, full_name, role, employee_id, active FROM users ORDER BY id;
