-- ============================================================================
-- HRFlow - Cấu trúc cơ sở dữ liệu
-- MySQL 8.x / XAMPP
-- ============================================================================

CREATE DATABASE IF NOT EXISTS hrflow
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;

USE hrflow;

-- TÀI KHOẢN ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    role ENUM('admin','hr','manager','employee') NOT NULL DEFAULT 'hr',
    employee_id INT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_users_role_active (role, active),
    INDEX idx_users_employee (employee_id)
) ENGINE=InnoDB;

-- PHÒNG BAN ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS departments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(20) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    description TEXT
) ENGINE=InnoDB;

-- NHÂN VIÊN ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employees (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(30) NOT NULL UNIQUE,
    full_name VARCHAR(120) NOT NULL,
    gender VARCHAR(10),
    dob DATE,
    phone VARCHAR(30),
    email VARCHAR(120),
    department_id INT NULL,
    position VARCHAR(120),
    start_date DATE,
    base_salary DECIMAL(15,2) NOT NULL DEFAULT 0,
    status ENUM('active','inactive','leave') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_employees_department (department_id),
    INDEX idx_employees_status (status),
    CONSTRAINT fk_employees_department
        FOREIGN KEY (department_id) REFERENCES departments(id)
        ON DELETE SET NULL
) ENGINE=InnoDB;

-- CHẤM CÔNG -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance (
    id INT AUTO_INCREMENT PRIMARY KEY,
    employee_id INT NOT NULL,
    work_date DATE NOT NULL,
    check_in TIME NULL,
    check_out TIME NULL,
    status ENUM('present','late','absent','leave') NOT NULL DEFAULT 'present',
    note VARCHAR(255),
    UNIQUE KEY uq_attendance_employee_date (employee_id, work_date),
    INDEX idx_attendance_date (work_date),
    CONSTRAINT fk_attendance_employee
        FOREIGN KEY (employee_id) REFERENCES employees(id)
        ON DELETE CASCADE
) ENGINE=InnoDB;

-- NGHỈ PHÉP ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leaves (
    id INT AUTO_INCREMENT PRIMARY KEY,
    employee_id INT NOT NULL,
    type VARCHAR(50) NOT NULL,
    from_date DATE NOT NULL,
    to_date DATE NOT NULL,
    days DECIMAL(5,2) NOT NULL,
    reason TEXT,
    status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
    approved_by INT NULL,
    approved_at DATETIME NULL,
    INDEX idx_leaves_employee_status (employee_id, status),
    INDEX idx_leaves_status (status),
    CONSTRAINT fk_leaves_employee
        FOREIGN KEY (employee_id) REFERENCES employees(id)
        ON DELETE CASCADE,
    CONSTRAINT fk_leaves_approver
        FOREIGN KEY (approved_by) REFERENCES users(id)
        ON DELETE SET NULL
) ENGINE=InnoDB;

-- BẢNG LƯƠNG --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payroll (
    id INT AUTO_INCREMENT PRIMARY KEY,
    employee_id INT NOT NULL,
    pay_month CHAR(7) NOT NULL,
    base_salary DECIMAL(15,2) NOT NULL DEFAULT 0,
    allowance DECIMAL(15,2) NOT NULL DEFAULT 0,
    bonus DECIMAL(15,2) NOT NULL DEFAULT 0,
    deduction DECIMAL(15,2) NOT NULL DEFAULT 0,
    net_salary DECIMAL(15,2) NOT NULL DEFAULT 0,
    status ENUM('draft','approved','paid') NOT NULL DEFAULT 'draft',
    UNIQUE KEY uq_payroll_employee_month (employee_id, pay_month),
    INDEX idx_payroll_month (pay_month),
    CONSTRAINT fk_payroll_employee
        FOREIGN KEY (employee_id) REFERENCES employees(id)
        ON DELETE CASCADE
) ENGINE=InnoDB;

-- DỮ LIỆU MẪU ------------------------------------------------------------------
INSERT INTO departments (code, name, description)
SELECT 'IT', 'Công nghệ', 'Phát triển và vận hành hệ thống'
WHERE NOT EXISTS (SELECT 1 FROM departments WHERE code = 'IT');

INSERT INTO departments (code, name, description)
SELECT 'KD', 'Kinh doanh', 'Kinh doanh và chăm sóc khách hàng'
WHERE NOT EXISTS (SELECT 1 FROM departments WHERE code = 'KD');

INSERT INTO departments (code, name, description)
SELECT 'HR', 'Nhân sự', 'Tuyển dụng, đào tạo và phúc lợi'
WHERE NOT EXISTS (SELECT 1 FROM departments WHERE code = 'HR');

INSERT INTO departments (code, name, description)
SELECT 'TC', 'Tài chính', 'Kế toán và quản trị tài chính'
WHERE NOT EXISTS (SELECT 1 FROM departments WHERE code = 'TC');

INSERT INTO users (username, password_hash, full_name, role, active)
SELECT
    'admin',
    '$2y$12$9/mGoIy1ASmIE1X1DTHk/uDYb6E4yM4ERy3HNfpqawMK5UyaBArSC',
    'Quản trị hệ thống',
    'admin',
    1
WHERE NOT EXISTS (SELECT 1 FROM users WHERE username = 'admin');

INSERT INTO employees
    (code, full_name, gender, phone, email, department_id, position, start_date, base_salary, status)
SELECT
    'EMP001',
    'Nguyễn Văn Nhân Viên',
    'Nam',
    '0900000001',
    'employee@hrflow.local',
    (SELECT id FROM departments WHERE code = 'IT' LIMIT 1),
    'Nhân viên',
    CURDATE(),
    10000000,
    'active'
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
SET employee_id = (SELECT id FROM employees WHERE code = 'EMP001' LIMIT 1)
WHERE username = 'employee' AND role = 'employee';

INSERT INTO payroll
    (employee_id, pay_month, base_salary, allowance, bonus, deduction, net_salary, status)
SELECT
    (SELECT id FROM employees WHERE code = 'EMP001' LIMIT 1),
    DATE_FORMAT(CURDATE(), '%Y-%m'),
    10000000,
    500000,
    0,
    0,
    10500000,
    'draft'
WHERE NOT EXISTS (
    SELECT 1 FROM payroll
    WHERE employee_id = (SELECT id FROM employees WHERE code = 'EMP001' LIMIT 1)
      AND pay_month = DATE_FORMAT(CURDATE(), '%Y-%m')
);

-- FK users.employee_id có thể chưa tồn tại trong database cũ.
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
