-- HRFlow - Sửa tài khoản nhân viên demo
USE hrflow;

INSERT INTO employees
    (code, full_name, gender, phone, email, department_id, position, start_date, base_salary, status)
SELECT
    'EMP001', 'Nguyễn Văn Nhân Viên', 'Nam', '0900000001', 'employee@hrflow.local',
    (SELECT id FROM departments WHERE code = 'IT' LIMIT 1), 'Nhân viên', CURDATE(), 10000000, 'active'
WHERE NOT EXISTS (SELECT 1 FROM employees WHERE code = 'EMP001');

UPDATE users
SET role = 'employee',
    employee_id = (SELECT id FROM employees WHERE code = 'EMP001' LIMIT 1),
    active = 1,
    full_name = 'Nguyễn Văn Nhân Viên'
WHERE username = 'employee';

SELECT id, username, role, employee_id, active
FROM users
WHERE username = 'employee';
