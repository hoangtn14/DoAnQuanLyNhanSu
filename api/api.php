<?php
declare(strict_types=1);

// =============================================================================
// API của hệ thống HRFlow
// PHP + PDO + MySQL + xác thực độc lập cho từng tab trình duyệt
// =============================================================================

ini_set('display_errors', '0');

// Xác thực dựa trên bảng mã phiên của máy chủ, không dựa vào cookie PHP.
// Các tab chia sẻ cookie, nhưng mỗi tab gửi mã ngẫu nhiên riêng qua X-HRFlow-Tab-Token.
// MySQL chỉ lưu giá trị băm của mã phiên để tăng tính bảo mật.
$hrflowTabToken = strtolower(trim((string) ($_SERVER['HTTP_X_HRFLOW_TAB_TOKEN'] ?? '')));
$hrflowHasValidTabToken = preg_match('/^[a-f0-9]{64}$/', $hrflowTabToken) === 1;
$GLOBALS['hrflowCurrentUserId'] = 0;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/attendance_engine.php';

// Tự tạo bảng phiên đăng nhập để không phải cập nhật SQL thủ công cho cơ sở dữ liệu cũ.
// Chỉ lưu mã băm; mã gốc ở sessionStorage của từng tab.
$pdo->exec("CREATE TABLE IF NOT EXISTS hrflow_sessions (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    user_id INT NOT NULL,
    created_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL,
    last_seen DATETIME NOT NULL,
    INDEX idx_hrflow_sessions_user_expiry (user_id, expires_at),
    INDEX idx_hrflow_sessions_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

// Xóa mã phiên hết hạn, bao gồm phiên còn sót lại từ các tab đã đóng.
$pdo->exec('DELETE FROM hrflow_sessions WHERE expires_at < NOW()');

// QUY TẮC TÍNH LƯƠNG THEO GIỜ (điều chỉnh được theo quy chế công ty):
// Lương giờ = lương cơ bản tháng / (26 ngày tiêu chuẩn × 8 giờ/ngày).
// Khung giờ thường: 08:00–12:00, 13:00–17:00; nghỉ trưa 12:00–13:00 không tính công.
// Giờ làm thêm sau 17:00 tính riêng với hệ số 1,5, tránh cộng trùng tiền công.
// Chỉ tính khi có cả giờ vào và giờ ra hợp lệ; bản ghi vắng/nghỉ không tính lương.
const STANDARD_MONTHLY_WORK_DAYS = 26;
const STANDARD_DAILY_WORK_HOURS = 8;
const OVERTIME_MULTIPLIER = 1.5;

function responseJson(array $data, int $statusCode = 200): never
{
    http_response_code($statusCode);
    echo json_encode(
        $data,
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES,
    );
    exit;
}

function errorResponse(string $message, int $statusCode = 400, ?Throwable $exception = null): never
{
    if ($exception) {
        error_log('[HRFlow API] ' . $exception->getMessage());
    }

    $payload = ['error' => $message];

    if ($exception && HRFLOW_DEBUG) {
        $payload['detail'] = $exception->getMessage();
    }

    responseJson($payload, $statusCode);
}

function requestBody(): array
{
    $raw = file_get_contents('php://input');

    if ($raw === false || trim($raw) === '') {
        return [];
    }

    try {
        $data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $exception) {
        errorResponse('Dữ liệu gửi lên không hợp lệ.', 400, $exception);
    }

    return is_array($data) ? $data : [];
}

function intValue(mixed $value, int $default = 0): int
{
    return is_numeric($value) ? (int) $value : $default;
}

function floatValue(mixed $value, float $default = 0): float
{
    return is_numeric($value) ? (float) $value : $default;
}

/** Lấy mã phiên ngẫu nhiên đã lưu cho tab trình duyệt hiện tại. */
function currentTabToken(): string
{
    $token = strtolower(trim((string) ($_SERVER['HTTP_X_HRFLOW_TAB_TOKEN'] ?? '')));
    return preg_match('/^[a-f0-9]{64}$/', $token) === 1 ? $token : '';
}

/** Lấy ID tài khoản đã xác thực từ MySQL trong yêu cầu hiện tại. */
function currentUserId(): int
{
    return max(0, (int) ($GLOBALS['hrflowCurrentUserId'] ?? 0));
}

/** Đăng ký mã phiên cho tab sau khi xác minh mật khẩu thành công. */
function setCurrentTabUser(PDO $pdo, int $userId): void
{
    $token = currentTabToken();
    if ($token === '') {
        responseJson(['error' => 'Thiếu mã phiên của tab. Hãy tải lại trang rồi đăng nhập lại.'], 400);
    }

    $tokenHash = hash('sha256', $token);
    $statement = $pdo->prepare(
        'INSERT INTO hrflow_sessions (token_hash, user_id, created_at, expires_at, last_seen)
         VALUES (?, ?, NOW(), DATE_ADD(NOW(), INTERVAL 12 HOUR), NOW())
         ON DUPLICATE KEY UPDATE
            user_id = VALUES(user_id),
            created_at = NOW(),
            expires_at = DATE_ADD(NOW(), INTERVAL 12 HOUR),
            last_seen = NOW()'
    );
    $statement->execute([$tokenHash, $userId]);
    $GLOBALS['hrflowCurrentUserId'] = $userId;
}

/** Chỉ thu hồi mã phiên của tab hiện tại. */
function clearCurrentTabSession(PDO $pdo): void
{
    $token = currentTabToken();
    if ($token !== '') {
        $statement = $pdo->prepare('DELETE FROM hrflow_sessions WHERE token_hash = ?');
        $statement->execute([hash('sha256', $token)]);
    }
    $GLOBALS['hrflowCurrentUserId'] = 0;
}

function currentUser(PDO $pdo): ?array
{
    $token = currentTabToken();
    if ($token === '') {
        return null;
    }

    $tokenHash = hash('sha256', $token);
    $statement = $pdo->prepare(
        'SELECT u.id, u.username, u.full_name, u.role, u.employee_id, u.active
         FROM hrflow_sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > NOW()
         LIMIT 1'
    );
    $statement->execute([$tokenHash]);
    $row = $statement->fetch();

    if (!$row || (int) $row['active'] !== 1) {
        $delete = $pdo->prepare('DELETE FROM hrflow_sessions WHERE token_hash = ?');
        $delete->execute([$tokenHash]);
        $GLOBALS['hrflowCurrentUserId'] = 0;
        return null;
    }

    // Gia hạn phiên theo từng yêu cầu trong khoảng 12 giờ. Quyền và trạng thái tài khoản
    // luôn được đọc lại từ MySQL, không tin vào quyền tự khai từ trình duyệt.
    $update = $pdo->prepare(
        'UPDATE hrflow_sessions SET last_seen = NOW(), expires_at = DATE_ADD(NOW(), INTERVAL 12 HOUR)
         WHERE token_hash = ?'
    );
    $update->execute([$tokenHash]);
    $GLOBALS['hrflowCurrentUserId'] = (int) $row['id'];

    return $row;
}

function requireAuth(PDO $pdo): array
{
    $user = currentUser($pdo);

    if (!$user) {
        if (currentTabToken() === '') {
            responseJson([
                'error' => 'Thiếu mã phiên của tab (X-HRFlow-Tab-Token). Hãy tải lại trang và đăng nhập lại.',
            ], 401);
        }

        responseJson(['error' => 'Chưa đăng nhập hoặc phiên của tab đã hết hạn. Vui lòng đăng nhập lại.'], 401);
    }

    return $user;
}

function requireRoles(PDO $pdo, array $roles): array
{
    $user = requireAuth($pdo);

    if (!in_array($user['role'], $roles, true)) {
        responseJson([
            'error' => 'Bạn không có quyền thực hiện thao tác này.',
            'role' => $user['role'],
        ], 403);
    }

    return $user;
}

/** Manager chỉ được làm việc với nhân viên cùng phòng ban đã liên kết. */
function managerDepartmentId(PDO $pdo, array $user): int
{
    if ($user['role'] !== 'manager') {
        return 0;
    }
    if (empty($user['employee_id'])) {
        errorResponse('Tài khoản Manager chưa liên kết hồ sơ nhân viên/phòng ban.', 403);
    }
    $statement = $pdo->prepare('SELECT department_id FROM employees WHERE id = ?');
    $statement->execute([(int) $user['employee_id']]);
    $id = (int) $statement->fetchColumn();
    if ($id <= 0) {
        errorResponse('Hồ sơ Manager chưa được gán phòng ban.', 403);
    }
    return $id;
}

/** Xác thực nhân viên nằm trong phòng ban mà Manager phụ trách. */
function assertEmployeeScope(PDO $pdo, array $user, int $employeeId): void
{
    if ($user['role'] !== 'manager') {
        return;
    }
    $departmentId = managerDepartmentId($pdo, $user);
    $statement = $pdo->prepare('SELECT COUNT(*) FROM employees WHERE id = ? AND department_id = ?');
    $statement->execute([$employeeId, $departmentId]);
    if (!(int) $statement->fetchColumn()) {
        errorResponse('Bạn chỉ được quản lý nhân viên thuộc phòng ban của mình.', 403);
    }
}

/** Đơn nghỉ hoặc thay đổi phải thuộc phòng ban của Manager. */
function assertLeaveScope(PDO $pdo, array $user, int $leaveId): void
{
    if ($user['role'] !== 'manager') {
        return;
    }
    $statement = $pdo->prepare('SELECT employee_id FROM leaves WHERE id = ?');
    $statement->execute([$leaveId]);
    $employeeId = (int) $statement->fetchColumn();
    if (!$employeeId) {
        errorResponse('Không tìm thấy đơn nghỉ phép.', 404);
    }
    assertEmployeeScope($pdo, $user, $employeeId);
}

/** Bản ghi lương đã duyệt/trả là ảnh chụp số tiền tại thời điểm phê duyệt. */
function payrollIsLocked(array $row): bool
{
    return !empty($row['locked_at']) || in_array((string) ($row['status'] ?? ''), ['approved', 'paid'], true);
}

function validDate(string $value): bool
{
    $date = DateTime::createFromFormat('Y-m-d', $value);
    return $date !== false && $date->format('Y-m-d') === $value;
}

function validMonth(string $value): bool
{
    return (bool) preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $value);
}

function validTime(?string $value): bool
{
    if ($value === null || $value === '') {
        return true;
    }

    return (bool) preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/', $value);
}

function normalizeNullableString(mixed $value, int $maxLength = 255): ?string
{
    $value = trim((string) ($value ?? ''));
    return $value === '' ? null : mb_substr($value, 0, $maxLength);
}

/** Đổi giờ hợp lệ HH:MM[:SS] thành số giây tính từ 00:00. */
function timeToSeconds(?string $value): ?int
{
    if ($value === null || trim($value) === '') {
        return null;
    }

    $value = trim($value);
    if (!validTime($value)) {
        return null;
    }

    $parts = array_map('intval', explode(':', $value));
    $hours = $parts[0] ?? 0;
    $minutes = $parts[1] ?? 0;
    $seconds = $parts[2] ?? 0;

    return ($hours * 3600) + ($minutes * 60) + $seconds;
}

/** Ca hành chính dùng làm mặc định khi nhân viên chưa được phân ca trong ngày. */
function defaultAttendanceShift(): array
{
    return [
        'scheduled_shift_id' => null,
        'shift_name' => 'Ca hành chính mặc định',
        'start_time' => '08:00:00',
        'end_time' => '17:00:00',
        'break_start' => '12:00:00',
        'break_end' => '13:00:00',
        'break_minutes' => 60,
        'source' => 'default',
    ];
}

/** Lấy cấu hình ca đã phân từ một dòng truy vấn chấm công; không có thì dùng ca mặc định. */
function attendanceShiftFromRow(array $row): array
{
    if (empty($row['scheduled_shift_id'])) {
        return defaultAttendanceShift();
    }

    return [
        'scheduled_shift_id' => (int) $row['scheduled_shift_id'],
        'shift_name' => (string) ($row['shift_name'] ?? 'Ca đã phân'),
        'start_time' => (string) ($row['shift_start_time'] ?? ''),
        'end_time' => (string) ($row['shift_end_time'] ?? ''),
        'break_start' => $row['shift_break_start'] ?? null,
        'break_end' => $row['shift_break_end'] ?? null,
        'break_minutes' => (int) ($row['shift_break_minutes'] ?? 0),
        'source' => 'schedule',
    ];
}

/** Tra cứu ca làm của một nhân viên trong một ngày; nếu chưa phân thì dùng ca hành chính. */
function attendanceShiftForDate(PDO $pdo, int $employeeId, string $workDate): array
{
    $statement = $pdo->prepare(
        'SELECT w.id AS scheduled_shift_id, w.name AS shift_name,
                w.start_time AS shift_start_time, w.end_time AS shift_end_time,
                w.break_start AS shift_break_start, w.break_end AS shift_break_end,
                w.break_minutes AS shift_break_minutes
         FROM work_schedule s
         INNER JOIN work_shifts w ON w.id = s.shift_id
         WHERE s.employee_id = ? AND s.work_date = ?
         LIMIT 1'
    );
    $statement->execute([$employeeId, $workDate]);
    $row = $statement->fetch(PDO::FETCH_ASSOC);

    return $row ? attendanceShiftFromRow($row) : defaultAttendanceShift();
}

/** Tự xác định trạng thái chấm công theo giờ bắt đầu của ca được phân. */
function attendanceStatusFromInput(string $requestedStatus, ?string $checkIn, array $shift): string
{
    if (in_array($requestedStatus, ['absent', 'leave'], true)) {
        return $requestedStatus;
    }

    if ($checkIn === null || trim($checkIn) === '') {
        return $requestedStatus === 'auto' ? 'absent' : $requestedStatus;
    }

    $checkInSeconds = timeToSeconds($checkIn);
    $shiftStartSeconds = timeToSeconds((string) ($shift['start_time'] ?? ''));
    if ($checkInSeconds === null || $shiftStartSeconds === null) {
        return 'present';
    }

    return $checkInSeconds > $shiftStartSeconds ? 'late' : 'present';
}

/** Tổng hợp lương theo giờ thực tế và ca làm được phân trong từng ngày của tháng. */
function monthlyHourlySummary(PDO $pdo, int $employeeId, string $month, float $monthlyBaseSalary): array
{
    $hourlyRate = max(0, $monthlyBaseSalary) / (STANDARD_MONTHLY_WORK_DAYS * STANDARD_DAILY_WORK_HOURS);
    $regularMinutes = 0;
    $overtimeMinutes = 0;
    $invalidAttendanceRecords = 0;

    if ($employeeId > 0 && validMonth($month)) {
        [$monthStart, $monthEnd] = monthStartEnd($month);
        $statement = $pdo->prepare(
            'SELECT a.check_in, a.check_out, a.status,
                    w.id AS scheduled_shift_id, w.name AS shift_name,
                    w.start_time AS shift_start_time, w.end_time AS shift_end_time,
                    w.break_start AS shift_break_start, w.break_end AS shift_break_end,
                    w.break_minutes AS shift_break_minutes
             FROM attendance a
             LEFT JOIN work_schedule s
               ON s.employee_id = a.employee_id AND s.work_date = a.work_date
             LEFT JOIN work_shifts w ON w.id = s.shift_id
             WHERE a.employee_id = ? AND a.work_date >= ? AND a.work_date < ?'
        );
        $statement->execute([$employeeId, $monthStart, $monthEnd]);

        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $record) {
            $shift = attendanceShiftFromRow($record);
            $calculation = hrflowCalculateStandardShift(
                isset($record['check_in']) ? (string) $record['check_in'] : null,
                isset($record['check_out']) ? (string) $record['check_out'] : null,
                (string) ($record['status'] ?? 'present'),
                $shift,
            );

            if (!$calculation['is_valid']) {
                if (!empty($record['check_in']) || !empty($record['check_out'])) {
                    $invalidAttendanceRecords++;
                }
                continue;
            }

            $regularMinutes += (int) $calculation['regular_minutes'];
            $overtimeMinutes += (int) $calculation['overtime_minutes'];
        }
    }

    return [
        'hourly_rate' => round($hourlyRate, 2),
        'regular_minutes' => $regularMinutes,
        'regular_hours' => round($regularMinutes / 60, 2),
        'regular_pay' => round($hourlyRate * ($regularMinutes / 60), 0),
        'overtime_minutes' => $overtimeMinutes,
        'overtime_hours' => round($overtimeMinutes / 60, 2),
        'overtime_pay' => round($hourlyRate * OVERTIME_MULTIPLIER * ($overtimeMinutes / 60), 0),
        'invalid_attendance_records' => $invalidAttendanceRecords,
    ];
}

/** Tổng hợp tiền tăng ca từ số phút đã được bộ tính ca xác định. */
function overtimeSummaryFromMinutes(int $minutes, float $monthlyBaseSalary): array
{
    $minutes = max(0, $minutes);
    $hours = $minutes / 60;
    $hourlyBaseSalary = max(0, $monthlyBaseSalary) / (STANDARD_MONTHLY_WORK_DAYS * STANDARD_DAILY_WORK_HOURS);
    $overtimePay = round($hourlyBaseSalary * OVERTIME_MULTIPLIER * $hours, 0);

    return [
        'overtime_minutes' => $minutes,
        'overtime_hours' => round($hours, 2),
        'overtime_pay' => $overtimePay,
    ];
}

/** Bổ sung phân loại thời gian và tiền công cho một dòng chấm công. */
function attendanceDetails(array $row, float $monthlyBaseSalary): array
{
    $checkIn = isset($row['check_in']) ? (string) $row['check_in'] : null;
    $checkOut = isset($row['check_out']) ? (string) $row['check_out'] : null;
    $shift = attendanceShiftFromRow($row);
    $calculation = hrflowCalculateStandardShift(
        $checkIn,
        $checkOut,
        (string) ($row['status'] ?? 'present'),
        $shift,
    );

    $regularMinutes = $calculation['is_valid'] ? (int) $calculation['regular_minutes'] : 0;
    $overtimeMinutes = $calculation['is_valid'] ? (int) $calculation['overtime_minutes'] : 0;
    $hourlyRate = max(0, $monthlyBaseSalary) / (STANDARD_MONTHLY_WORK_DAYS * STANDARD_DAILY_WORK_HOURS);
    $overtime = overtimeSummaryFromMinutes($overtimeMinutes, $monthlyBaseSalary);

    return array_merge($row, [
        'shift_name' => $shift['shift_name'],
        'shift_start_time' => $shift['start_time'],
        'shift_end_time' => $shift['end_time'],
        'shift_break_start' => $shift['break_start'],
        'shift_break_end' => $shift['break_end'],
        'shift_source' => $shift['source'],
        'calculation_status' => $calculation['is_valid'] ? 'valid' : 'invalid',
        'calculation_error' => $calculation['error_message'],
        'scheduled_minutes' => $calculation['scheduled_minutes'],
        'arrival_status' => $calculation['arrival_status'],
        'departure_status' => $calculation['departure_status'],
        'late_minutes' => $calculation['late_minutes'],
        'early_departure_minutes' => $calculation['early_departure_minutes'],
        'regular_minutes' => $regularMinutes,
        'regular_hours' => round($regularMinutes / 60, 2),
        'regular_pay' => round($hourlyRate * ($regularMinutes / 60), 0),
        'overtime_minutes' => $overtime['overtime_minutes'],
        'overtime_hours' => $overtime['overtime_hours'],
        'overtime_pay' => $overtime['overtime_pay'],
    ]);
}

/** Giữ tên hàm cũ để các nơi gọi tăng ca vẫn tương thích. */
function monthlyOvertimeSummary(PDO $pdo, int $employeeId, string $month, float $monthlyBaseSalary): array
{
    $summary = monthlyHourlySummary($pdo, $employeeId, $month, $monthlyBaseSalary);
    return [
        'overtime_minutes' => $summary['overtime_minutes'],
        'overtime_hours' => $summary['overtime_hours'],
        'overtime_pay' => $summary['overtime_pay'],
    ];
}

/** Tính bảng lương tháng theo giờ làm thường thực tế và giờ tăng ca. */
function payrollRowWithOvertime(PDO $pdo, array $row): array
{
    if (payrollIsLocked($row)) {
        // Không tính lại bảng lương đã chốt khi nhân viên sửa chấm công về sau.
        $row['hourly_rate'] = (float) ($row['base_salary'] ?? 0) / (STANDARD_MONTHLY_WORK_DAYS * STANDARD_DAILY_WORK_HOURS);
        $row['regular_minutes'] = (int) ($row['locked_regular_minutes'] ?? 0);
        $row['regular_hours'] = round($row['regular_minutes'] / 60, 2);
        $row['regular_pay'] = (float) ($row['locked_regular_pay'] ?? 0);
        $row['overtime_minutes'] = (int) ($row['locked_overtime_minutes'] ?? 0);
        $row['overtime_hours'] = round($row['overtime_minutes'] / 60, 2);
        $row['overtime_pay'] = (float) ($row['locked_overtime_pay'] ?? 0);
        $row['net_salary'] = (float) ($row['net_salary'] ?? 0);
        $row['is_locked'] = true;
        $row['legacy_snapshot'] = empty($row['locked_by']);
        return $row;
    }
    $summary = monthlyHourlySummary(
        $pdo,
        (int) ($row['employee_id'] ?? 0),
        (string) ($row['pay_month'] ?? ''),
        (float) ($row['base_salary'] ?? 0),
    );

    $row = array_merge($row, $summary);
    // Thực lĩnh = công giờ thường + tăng ca + phụ cấp + thưởng − khấu trừ.
    $row['net_salary'] = round(
        (float) $summary['regular_pay']
        + (float) ($row['allowance'] ?? 0)
        + (float) ($row['bonus'] ?? 0)
        + (float) $summary['overtime_pay']
        - (float) ($row['deduction'] ?? 0),
        0,
    );

    $row['is_locked'] = false;
    $row['legacy_snapshot'] = false;
    return $row;
}

/** Trả về tháng lương hiện tại theo múi giờ làm việc của Việt Nam. */
function currentBusinessMonth(): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('Asia/Ho_Chi_Minh')))->format('Y-m');
}

/**
 * Tạo các bảng lương nháp còn thiếu của tháng được chọn.
 * Không ghi đè bảng lương cũ để giữ nguyên các điều chỉnh thủ công hoặc trạng thái đã duyệt/đã trả.
 * Khi truyền ID nhân viên, chỉ tạo bảng lương cho nhân viên đó.
 */
function ensureMonthlyPayroll(PDO $pdo, string $month, ?int $employeeId = null): int
{
    if (!validMonth($month)) {
        return 0;
    }

    $lastDay = (new DateTimeImmutable(
        $month . '-01',
        new DateTimeZone('Asia/Ho_Chi_Minh'),
    ))->modify('last day of this month')->format('Y-m-d');

    $sql = "INSERT IGNORE INTO payroll
                (employee_id, pay_month, base_salary, allowance, bonus, deduction, net_salary, status)
            SELECT e.id, ?, e.base_salary, 0, 0, 0, 0, 'draft'
            FROM employees e
            WHERE e.status = 'active'
              AND (e.start_date IS NULL OR e.start_date <= ?)";
    $params = [$month, $lastDay];

    if ($employeeId !== null && $employeeId > 0) {
        $sql .= ' AND e.id = ?';
        $params[] = $employeeId;
    }

    $statement = $pdo->prepare($sql);
    $statement->execute($params);

    return $statement->rowCount();
}

/**
 * Đồng bộ tiền lương NHÁP với giờ chấm công đã lưu trong MySQL.
 * Gọi ngay trong transaction ghi chấm công, để không có tình trạng công đã đổi
 * mà net_salary ở bảng payroll vẫn giữ số cũ. Kỳ đã duyệt/đã trả là ảnh chụp
 * kế toán và không bao giờ tự ghi đè. Không chuyển trạng thái hay cấp quyền.
 */
function syncDraftPayrollAfterAttendance(PDO $pdo, int $employeeId, string $month): array
{
    if ($employeeId <= 0 || !validMonth($month)) {
        return ['status' => 'invalid'];
    }

    // Chỉ tự tạo kỳ hiện tại. Kỳ cũ chưa lập bảng lương không tự phát sinh.
    if ($month === currentBusinessMonth()) {
        ensureMonthlyPayroll($pdo, $month, $employeeId);
    }

    $find = $pdo->prepare('SELECT * FROM payroll WHERE employee_id = ? AND pay_month = ? LIMIT 1 FOR UPDATE');
    $find->execute([$employeeId, $month]);
    $payroll = $find->fetch(PDO::FETCH_ASSOC);
    if (!$payroll) {
        return ['status' => 'not_created'];
    }
    if (payrollIsLocked($payroll)) {
        return ['status' => 'locked', 'pay_month' => $month];
    }
    if ((string) $payroll['status'] !== 'draft') {
        return ['status' => 'not_draft', 'pay_month' => $month];
    }

    $calculated = payrollRowWithOvertime($pdo, $payroll);
    $update = $pdo->prepare("UPDATE payroll SET net_salary = ? WHERE id = ? AND status = 'draft' AND locked_at IS NULL");
    $update->execute([(float) $calculated['net_salary'], (int) $payroll['id']]);

    return [
        'status' => 'synced',
        'pay_month' => $month,
        'net_salary' => (float) $calculated['net_salary'],
        'regular_hours' => (float) $calculated['regular_hours'],
        'overtime_hours' => (float) $calculated['overtime_hours'],
    ];
}

/** Chặn chỉnh sửa bởi Manager khi kỳ lương đã khóa. */
function isMonthPayrollLocked(PDO $pdo, int $employeeId, string $month): bool
{
    $statement = $pdo->prepare("SELECT COUNT(*) FROM payroll
        WHERE employee_id = ? AND pay_month = ?
          AND (locked_at IS NOT NULL OR status IN ('approved','paid'))");
    $statement->execute([$employeeId, $month]);
    return (int) $statement->fetchColumn() > 0;
}

function employeeExists(PDO $pdo, int $employeeId): bool
{
    if ($employeeId <= 0) {
        return false;
    }

    $statement = $pdo->prepare('SELECT id FROM employees WHERE id = ? LIMIT 1');
    $statement->execute([$employeeId]);
    return (bool) $statement->fetchColumn();
}

function departmentExists(PDO $pdo, int $departmentId): bool
{
    if ($departmentId <= 0) {
        return false;
    }

    $statement = $pdo->prepare('SELECT id FROM departments WHERE id = ? LIMIT 1');
    $statement->execute([$departmentId]);
    return (bool) $statement->fetchColumn();
}

function employeeForCurrentUser(PDO $pdo, array $user): ?array
{
    if (empty($user['employee_id'])) {
        return null;
    }

    $statement = $pdo->prepare(
        'SELECT e.*, d.name AS dept_name
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         WHERE e.id = ?
         LIMIT 1',
    );
    $statement->execute([(int) $user['employee_id']]);
    $employee = $statement->fetch();

    return $employee ?: null;
}

function monthStartEnd(string $month): array
{
    $start = $month . '-01';
    $end = date('Y-m-d', strtotime($start . ' +1 month'));
    return [$start, $end];
}

$action = trim((string) ($_GET['action'] ?? ''));
$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));

// =============================================================================
// XÁC THỰC
// =============================================================================

if ($action === 'login' && $method === 'POST') {
    $body = requestBody();
    $username = trim((string) ($body['username'] ?? ''));
    $password = (string) ($body['password'] ?? '');

    if ($username === '' || $password === '') {
        responseJson(['error' => 'Vui lòng nhập tài khoản và mật khẩu.'], 422);
    }

    try {
        $statement = $pdo->prepare(
            'SELECT id, username, password_hash, full_name, role, employee_id, active
             FROM users
             WHERE username = ?
             LIMIT 1',
        );
        $statement->execute([$username]);
        $user = $statement->fetch();

        if (!$user || (int) $user['active'] !== 1 || !password_verify($password, $user['password_hash'])) {
            responseJson(['error' => 'Sai tài khoản hoặc mật khẩu.'], 401);
        }

        if (currentTabToken() === '') {
            responseJson(['error' => 'Thiếu mã phiên của tab. Hãy tải lại trang rồi đăng nhập lại.'], 400);
        }

        // Ghi mã phiên của tab vào MySQL; các tab khác có mã riêng.
        // Đăng nhập hoặc đăng xuất tab này không ảnh hưởng đến tab khác.
        setCurrentTabUser($pdo, (int) $user['id']);

        unset($user['password_hash']);
        responseJson($user);
    } catch (Throwable $exception) {
        errorResponse('Không thể đăng nhập.', 500, $exception);
    }
}

if ($action === 'logout') {
    clearCurrentTabSession($pdo);
    responseJson(['ok' => true]);
}

if ($action === 'me') {
    try {
        $user = requireAuth($pdo);
        responseJson($user);
    } catch (Throwable $exception) {
        errorResponse('Không thể lấy thông tin tài khoản.', 500, $exception);
    }
}

$user = requireAuth($pdo);

try {
    // =========================================================================
    // CỔNG NHÂN VIÊN
    // =========================================================================

    if ($action === 'employee_overview' && $method === 'GET') {
        requireRoles($pdo, ['employee']);

        $employee = employeeForCurrentUser($pdo, $user);
        if (!$employee) {
            responseJson(['error' => 'Tài khoản nhân viên chưa được liên kết với hồ sơ nhân viên.'], 422);
        }

        $month = currentBusinessMonth();
        ensureMonthlyPayroll($pdo, $month, (int) $employee['id']);
        $today = (new DateTimeImmutable('now', new DateTimeZone('Asia/Ho_Chi_Minh')))->format('Y-m-d');
        [$monthStart, $monthEnd] = monthStartEnd($month);

        $attendanceStatement = $pdo->prepare(
            'SELECT a.id, a.work_date, a.check_in, a.check_out, a.status, a.note,
                    w.id AS scheduled_shift_id, w.name AS shift_name,
                    w.start_time AS shift_start_time, w.end_time AS shift_end_time,
                    w.break_start AS shift_break_start, w.break_end AS shift_break_end,
                    w.break_minutes AS shift_break_minutes
             FROM attendance a
             LEFT JOIN work_schedule s ON s.employee_id = a.employee_id AND s.work_date = a.work_date
             LEFT JOIN work_shifts w ON w.id = s.shift_id
             WHERE a.employee_id = ? AND a.work_date >= ? AND a.work_date < ?
             ORDER BY a.work_date DESC',
        );
        $attendanceStatement->execute([(int) $employee['id'], $monthStart, $monthEnd]);
        $attendance = $attendanceStatement->fetchAll();
        $attendance = array_map(
            static fn (array $row): array => attendanceDetails($row, (float) $employee['base_salary']),
            $attendance,
        );

        $daysWorked = 0;
        foreach ($attendance as $row) {
            if (in_array($row['status'], ['present', 'late'], true)) {
                $daysWorked++;
            }
        }

        $todayStatement = $pdo->prepare(
            'SELECT a.id, a.work_date, a.check_in, a.check_out, a.status, a.note,
                    w.id AS scheduled_shift_id, w.name AS shift_name,
                    w.start_time AS shift_start_time, w.end_time AS shift_end_time,
                    w.break_start AS shift_break_start, w.break_end AS shift_break_end,
                    w.break_minutes AS shift_break_minutes
             FROM attendance a
             LEFT JOIN work_schedule s ON s.employee_id = a.employee_id AND s.work_date = a.work_date
             LEFT JOIN work_shifts w ON w.id = s.shift_id
             WHERE a.employee_id = ? AND a.work_date = ?
             LIMIT 1',
        );
        $todayStatement->execute([(int) $employee['id'], $today]);
        $todayAttendance = $todayStatement->fetch() ?: null;
        if ($todayAttendance) {
            $todayAttendance = attendanceDetails($todayAttendance, (float) $employee['base_salary']);
        }

        $leaveStatement = $pdo->prepare(
            'SELECT id, type, from_date, to_date, days, reason, status
             FROM leaves
             WHERE employee_id = ?
             ORDER BY id DESC
             LIMIT 10',
        );
        $leaveStatement->execute([(int) $employee['id']]);
        $leaves = $leaveStatement->fetchAll();

        $payrollStatement = $pdo->prepare(
            'SELECT pay_month, base_salary, allowance, bonus, deduction, net_salary, status
             FROM payroll
             WHERE employee_id = ?
             ORDER BY pay_month DESC
             LIMIT 1',
        );
        $payrollStatement->execute([(int) $employee['id']]);
        $latestPayroll = $payrollStatement->fetch() ?: null;
        if ($latestPayroll) {
            $latestPayroll = payrollRowWithOvertime($pdo, array_merge($latestPayroll, [
                'employee_id' => (int) $employee['id'],
            ]));
        }

        // Lấy mức lương của kỳ hiện tại để nhất quán với các điều chỉnh ở bảng lương.
        $currentPayrollStatement = $pdo->prepare(
            'SELECT base_salary, allowance, bonus, deduction FROM payroll
             WHERE employee_id = ? AND pay_month = ? LIMIT 1'
        );
        $currentPayrollStatement->execute([(int) $employee['id'], $month]);
        $currentPayroll = $currentPayrollStatement->fetch() ?: [];
        $monthlyBase = (float) ($currentPayroll['base_salary'] ?? $employee['base_salary']);
        // Lương dự kiến trên cổng nhân viên lấy theo số giờ, không lấy ngày công × lương ngày.
        $monthSummary = monthlyHourlySummary($pdo, (int) $employee['id'], $month, $monthlyBase);
        $estimatedSalary = round(
            (float) $monthSummary['regular_pay']
            + (float) ($currentPayroll['allowance'] ?? 0)
            + (float) ($currentPayroll['bonus'] ?? 0)
            + (float) $monthSummary['overtime_pay']
            - (float) ($currentPayroll['deduction'] ?? 0),
            0,
        );

        responseJson([
            'employee' => $employee,
            'month' => $month,
            'days_worked' => $daysWorked,
            'overtime_hours' => $monthSummary['overtime_hours'],
            'overtime_pay' => $monthSummary['overtime_pay'],
            'regular_hours' => $monthSummary['regular_hours'],
            'regular_pay' => $monthSummary['regular_pay'],
            'hourly_rate' => $monthSummary['hourly_rate'],
            'invalid_attendance_records' => $monthSummary['invalid_attendance_records'],
            'today' => $today,
            'today_attendance' => $todayAttendance,
            'attendance' => $attendance,
            'leaves' => $leaves,
            'latest_payroll' => $latestPayroll,
            'estimated_salary' => $estimatedSalary,
        ]);
    }

    if ($action === 'employee_checkin' && $method === 'POST') {
        requireRoles($pdo, ['employee']);
        $employee = employeeForCurrentUser($pdo, $user);

        if (!$employee) {
            responseJson(['error' => 'Tài khoản chưa liên kết nhân viên.'], 422);
        }

        $today = date('Y-m-d');
        $now = date('H:i:s');

        $statement = $pdo->prepare(
            'SELECT id, check_in, check_out
             FROM attendance
             WHERE employee_id = ? AND work_date = ?
             LIMIT 1',
        );
        $statement->execute([(int) $employee['id'], $today]);
        $existing = $statement->fetch();

        if ($existing && $existing['check_in']) {
            responseJson(['error' => 'Bạn đã chấm công vào hôm nay.'], 409);
        }

        $todayShift = attendanceShiftForDate($pdo, (int) $employee['id'], $today);
        $status = attendanceStatusFromInput('auto', $now, $todayShift);

        $pdo->beginTransaction();
        try {
            if ($existing) {
                $update = $pdo->prepare(
                    'UPDATE attendance SET check_in = ?, status = ? WHERE id = ?',
                );
                $update->execute([$now, $status, $existing['id']]);
            } else {
                $insert = $pdo->prepare(
                    'INSERT INTO attendance (employee_id, work_date, check_in, status)
                     VALUES (?, ?, ?, ?)',
                );
                $insert->execute([(int) $employee['id'], $today, $now, $status]);
            }
            $payrollSync = syncDraftPayrollAfterAttendance($pdo, (int) $employee['id'], substr($today, 0, 7));
            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $exception;
        }

        responseJson([
            'ok' => true,
            'message' => 'Chấm công vào thành công.',
            'payroll_sync' => $payrollSync,
            'check_in' => $now,
            'status' => $status,
        ]);
    }

    if ($action === 'employee_checkout' && $method === 'POST') {
        requireRoles($pdo, ['employee']);
        $employee = employeeForCurrentUser($pdo, $user);

        if (!$employee) {
            responseJson(['error' => 'Tài khoản chưa liên kết nhân viên.'], 422);
        }

        $today = date('Y-m-d');
        $now = date('H:i:s');

        $statement = $pdo->prepare(
            'SELECT id, check_in, check_out
             FROM attendance
             WHERE employee_id = ? AND work_date = ?
             LIMIT 1',
        );
        $statement->execute([(int) $employee['id'], $today]);
        $existing = $statement->fetch();

        if (!$existing || !$existing['check_in']) {
            responseJson(['error' => 'Bạn chưa chấm công vào hôm nay.'], 409);
        }

        if ($existing['check_out']) {
            responseJson(['error' => 'Bạn đã chấm công ra hôm nay.'], 409);
        }

        $pdo->beginTransaction();
        try {
            $update = $pdo->prepare('UPDATE attendance SET check_out = ? WHERE id = ?');
            $update->execute([$now, $existing['id']]);
            $payrollSync = syncDraftPayrollAfterAttendance($pdo, (int) $employee['id'], substr($today, 0, 7));
            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $exception;
        }
        $todayShift = attendanceShiftForDate($pdo, (int) $employee['id'], $today);
        $checkoutRow = array_merge([
            'check_in' => $existing['check_in'],
            'check_out' => $now,
            'status' => attendanceStatusFromInput('auto', (string) $existing['check_in'], $todayShift),
        ], [
            'scheduled_shift_id' => $todayShift['scheduled_shift_id'],
            'shift_name' => $todayShift['shift_name'],
            'shift_start_time' => $todayShift['start_time'],
            'shift_end_time' => $todayShift['end_time'],
            'shift_break_start' => $todayShift['break_start'],
            'shift_break_end' => $todayShift['break_end'],
            'shift_break_minutes' => $todayShift['break_minutes'],
        ]);
        $checkoutMetrics = attendanceDetails($checkoutRow, (float) $employee['base_salary']);

        responseJson([
            'ok' => true,
            'message' => 'Chấm công ra thành công.',
            'payroll_sync' => $payrollSync,
            'check_out' => $now,
            'departure_status' => $checkoutMetrics['departure_status'],
            'overtime_hours' => $checkoutMetrics['overtime_hours'],
            'overtime_pay' => $checkoutMetrics['overtime_pay'],
        ]);
    }

    // =========================================================================
    // BẢNG ĐIỀU KHIỂN
    // =========================================================================

    if ($action === 'dashboard' && $method === 'GET') {
        $requester = requireRoles($pdo, ['admin', 'hr', 'manager']);
        if ($requester['role'] === 'manager') {
            $dept = managerDepartmentId($pdo, $requester);
            $stmt = $pdo->prepare("SELECT COUNT(*) AS employees,
                 COALESCE(SUM(status = 'active'), 0) AS active,
                 (SELECT COUNT(*) FROM leaves l JOIN employees le ON le.id = l.employee_id
                  WHERE l.status = 'pending' AND le.department_id = ?) AS pending,
                 0 AS salary FROM employees WHERE department_id = ?");
            $stmt->execute([$dept, $dept]);
            responseJson($stmt->fetch() ?: []);
        }
        $statement = $pdo->query(
            "SELECT
                COUNT(*) AS employees,
                SUM(status = 'active') AS active,
                COALESCE((SELECT COUNT(*) FROM leaves WHERE status = 'pending'), 0) AS pending,
                COALESCE(SUM(CASE WHEN status = 'active' THEN base_salary ELSE 0 END), 0) AS salary
             FROM employees",
        );
        responseJson($statement->fetch() ?: [
            'employees' => 0,
            'active' => 0,
            'pending' => 0,
            'salary' => 0,
        ]);
    }

    // =========================================================================
    // QUẢN LÝ NHÂN VIÊN
    // =========================================================================

    if ($action === 'employees') {
        $requester = requireRoles($pdo, ['admin', 'hr', 'manager']);

        if ($method === 'GET') {
            if ($requester['role'] === 'manager') {
                $departmentId = managerDepartmentId($pdo, $requester);
                $statement = $pdo->prepare('SELECT e.*, d.name AS dept_name FROM employees e
                    LEFT JOIN departments d ON d.id = e.department_id
                    WHERE e.department_id = ? ORDER BY e.id DESC');
                $statement->execute([$departmentId]);
                $rows = $statement->fetchAll();
                foreach ($rows as &$person) {
                    unset($person['base_salary']); // Không tiết lộ lương cơ bản cho Manager.
                }
                unset($person);
                responseJson($rows);
            }
            $statement = $pdo->query(
                'SELECT e.*, d.name AS dept_name
                 FROM employees e
                 LEFT JOIN departments d ON d.id = e.department_id
                 ORDER BY e.id DESC',
            );
            responseJson($statement->fetchAll());
        }

        requireRoles($pdo, ['admin', 'hr']);
        $body = requestBody();

        if ($method === 'POST') {
            $code = trim((string) ($body['code'] ?? ''));
            $fullName = trim((string) ($body['full_name'] ?? ''));
            $status = (string) ($body['status'] ?? 'active');
            $departmentId = intValue($body['department_id'] ?? 0) ?: null;

            if ($code === '' || $fullName === '') {
                responseJson(['error' => 'Mã nhân viên và họ tên là bắt buộc.'], 422);
            }

            if (!in_array($status, ['active', 'inactive', 'leave'], true)) {
                responseJson(['error' => 'Trạng thái nhân viên không hợp lệ.'], 422);
            }

            if ($departmentId !== null && !departmentExists($pdo, $departmentId)) {
                responseJson(['error' => 'Phòng ban được chọn không tồn tại.'], 422);
            }

            if (!validDate((string) ($body['start_date'] ?? ''))) {
                responseJson(['error' => 'Ngày vào làm không hợp lệ.'], 422);
            }

            $duplicate = $pdo->prepare('SELECT id FROM employees WHERE code = ? LIMIT 1');
            $duplicate->execute([$code]);
            if ($duplicate->fetch()) {
                responseJson(['error' => 'Mã nhân viên đã tồn tại.'], 409);
            }

            $statement = $pdo->prepare(
                'INSERT INTO employees
                    (code, full_name, gender, dob, phone, email,
                     department_id, position, start_date, base_salary, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            $statement->execute([
                $code,
                $fullName,
                normalizeNullableString($body['gender'] ?? null, 10),
                (($body['dob'] ?? '') !== '' && validDate((string) $body['dob'])) ? $body['dob'] : null,
                normalizeNullableString($body['phone'] ?? null, 30),
                normalizeNullableString($body['email'] ?? null, 120),
                $departmentId,
                normalizeNullableString($body['position'] ?? null, 120),
                $body['start_date'],
                max(0, floatValue($body['base_salary'] ?? 0)),
                $status,
            ]);

            responseJson(['ok' => true, 'id' => (int) $pdo->lastInsertId()], 201);
        }

        if ($method === 'PUT') {
            $id = intValue($body['id'] ?? 0);
            $code = trim((string) ($body['code'] ?? ''));
            $fullName = trim((string) ($body['full_name'] ?? ''));
            $status = (string) ($body['status'] ?? 'active');
            $departmentId = intValue($body['department_id'] ?? 0) ?: null;
            $startDate = trim((string) ($body['start_date'] ?? ''));

            if ($id <= 0) {
                responseJson(['error' => 'Thiếu mã nhân viên cần sửa.'], 422);
            }
            if ($code === '' || $fullName === '') {
                responseJson(['error' => 'Mã nhân viên và họ tên là bắt buộc.'], 422);
            }
            if (!in_array($status, ['active', 'inactive', 'leave'], true)) {
                responseJson(['error' => 'Trạng thái nhân viên không hợp lệ.'], 422);
            }
            if ($departmentId !== null && !departmentExists($pdo, $departmentId)) {
                responseJson(['error' => 'Phòng ban được chọn không tồn tại.'], 422);
            }
            if (!validDate($startDate)) {
                responseJson(['error' => 'Ngày vào làm không hợp lệ.'], 422);
            }

            $exists = $pdo->prepare('SELECT id FROM employees WHERE id = ? LIMIT 1');
            $exists->execute([$id]);
            if (!$exists->fetch()) {
                responseJson(['error' => 'Không tìm thấy nhân viên cần sửa.'], 404);
            }

            $duplicate = $pdo->prepare('SELECT id FROM employees WHERE code = ? AND id <> ? LIMIT 1');
            $duplicate->execute([$code, $id]);
            if ($duplicate->fetch()) {
                responseJson(['error' => 'Mã nhân viên đã tồn tại.'], 409);
            }

            $dob = trim((string) ($body['dob'] ?? ''));
            if ($dob !== '' && !validDate($dob)) {
                responseJson(['error' => 'Ngày sinh không hợp lệ.'], 422);
            }

            $statement = $pdo->prepare(
                'UPDATE employees
                 SET code = ?, full_name = ?, gender = ?, dob = ?,
                     phone = ?, email = ?, department_id = ?, position = ?,
                     start_date = ?, base_salary = ?, status = ?
                 WHERE id = ?',
            );
            $statement->execute([
                $code,
                $fullName,
                normalizeNullableString($body['gender'] ?? null, 10),
                $dob === '' ? null : $dob,
                normalizeNullableString($body['phone'] ?? null, 30),
                normalizeNullableString($body['email'] ?? null, 120),
                $departmentId,
                normalizeNullableString($body['position'] ?? null, 120),
                $startDate,
                max(0, floatValue($body['base_salary'] ?? 0)),
                $status,
                $id,
            ]);

            responseJson(['ok' => true, 'message' => 'Đã cập nhật thông tin nhân viên.']);
        }

        if ($method === 'DELETE') {
            $id = intValue($_GET['id'] ?? 0);
            if ($id <= 0) {
                responseJson(['error' => 'Thiếu mã nhân viên cần xóa.'], 422);
            }

            $employeeCheck = $pdo->prepare('SELECT id, code, full_name FROM employees WHERE id = ? LIMIT 1');
            $employeeCheck->execute([$id]);
            $employee = $employeeCheck->fetch();

            if (!$employee) {
                responseJson(['error' => 'Không tìm thấy nhân viên cần xóa.'], 404);
            }

            try {
                $pdo->beginTransaction();

                // Giữ lại tài khoản để tránh tài khoản mồ côi nhưng khóa quyền đăng nhập.
                $unlinkUser = $pdo->prepare(
                    'UPDATE users SET employee_id = NULL, active = 0 WHERE employee_id = ?',
                );
                $unlinkUser->execute([$id]);

                foreach ([
                    'DELETE FROM payroll WHERE employee_id = ?',
                    'DELETE FROM attendance WHERE employee_id = ?',
                    'DELETE FROM leaves WHERE employee_id = ?',
                ] as $sql) {
                    $related = $pdo->prepare($sql);
                    $related->execute([$id]);
                }

                $delete = $pdo->prepare('DELETE FROM employees WHERE id = ?');
                $delete->execute([$id]);

                if ($delete->rowCount() !== 1) {
                    throw new RuntimeException('Không thể xóa hồ sơ nhân viên.');
                }

                $pdo->commit();

                responseJson([
                    'ok' => true,
                    'message' => 'Đã xóa nhân viên ' . $employee['code'] . ' - ' . $employee['full_name'] . '.',
                ]);
            } catch (Throwable $exception) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }

                // Phương án dự phòng: nếu còn ràng buộc dữ liệu khác, chuyển nhân viên sang ngừng hoạt động.
                try {
                    $fallback = $pdo->prepare("UPDATE employees SET status = 'inactive' WHERE id = ?");
                    $fallback->execute([$id]);
                    $disableUser = $pdo->prepare(
                        'UPDATE users SET active = 0, employee_id = NULL WHERE employee_id = ?',
                    );
                    $disableUser->execute([$id]);

                    responseJson([
                        'ok' => true,
                        'soft_deleted' => true,
                        'message' => 'Nhân viên được chuyển sang trạng thái ngừng làm việc vì vẫn còn dữ liệu liên quan.',
                    ]);
                } catch (Throwable $fallbackException) {
                    errorResponse('Không thể xóa nhân viên.', 500, $exception);
                }
            }
        }
    }

    // =========================================================================
    // QUẢN LÝ PHÒNG BAN
    // =========================================================================

    if ($action === 'departments') {
        $requester = requireRoles($pdo, ['admin', 'hr', 'manager']);

        if ($method === 'GET') {
            if ($requester['role'] === 'manager') {
                $stmt = $pdo->prepare('SELECT d.*, COUNT(e.id) AS employee_count
                    FROM departments d LEFT JOIN employees e ON e.department_id = d.id
                    WHERE d.id = ? GROUP BY d.id');
                $stmt->execute([managerDepartmentId($pdo, $requester)]);
                responseJson($stmt->fetchAll());
            }
            $statement = $pdo->query(
                'SELECT d.*, COUNT(e.id) AS employee_count
                 FROM departments d
                 LEFT JOIN employees e ON e.department_id = d.id
                 GROUP BY d.id
                 ORDER BY d.name',
            );
            responseJson($statement->fetchAll());
        }

        requireRoles($pdo, ['admin', 'hr']);
        $body = requestBody();

        if ($method === 'POST') {
            $code = trim((string) ($body['code'] ?? ''));
            $name = trim((string) ($body['name'] ?? ''));
            if ($code === '' || $name === '') {
                responseJson(['error' => 'Mã và tên phòng ban là bắt buộc.'], 422);
            }

            $duplicate = $pdo->prepare('SELECT id FROM departments WHERE code = ? LIMIT 1');
            $duplicate->execute([$code]);
            if ($duplicate->fetch()) {
                responseJson(['error' => 'Mã phòng ban đã tồn tại.'], 409);
            }

            $statement = $pdo->prepare(
                'INSERT INTO departments (code, name, description) VALUES (?, ?, ?)',
            );
            $statement->execute([
                $code,
                $name,
                normalizeNullableString($body['description'] ?? null, 1000),
            ]);
            responseJson(['ok' => true, 'id' => (int) $pdo->lastInsertId()], 201);
        }

        if ($method === 'PUT') {
            $id = intValue($body['id'] ?? 0);
            $code = trim((string) ($body['code'] ?? ''));
            $name = trim((string) ($body['name'] ?? ''));
            if ($id <= 0 || $code === '' || $name === '') {
                responseJson(['error' => 'Mã, tên và ID phòng ban là bắt buộc.'], 422);
            }

            $duplicate = $pdo->prepare('SELECT id FROM departments WHERE code = ? AND id <> ? LIMIT 1');
            $duplicate->execute([$code, $id]);
            if ($duplicate->fetch()) {
                responseJson(['error' => 'Mã phòng ban đã tồn tại.'], 409);
            }

            $statement = $pdo->prepare(
                'UPDATE departments SET code = ?, name = ?, description = ? WHERE id = ?',
            );
            $statement->execute([
                $code,
                $name,
                normalizeNullableString($body['description'] ?? null, 1000),
                $id,
            ]);

            responseJson(['ok' => true]);
        }

        if ($method === 'DELETE') {
            $id = intValue($_GET['id'] ?? 0);
            if ($id <= 0) {
                responseJson(['error' => 'Thiếu mã phòng ban cần xóa.'], 422);
            }

            $employeeCount = $pdo->prepare('SELECT COUNT(*) FROM employees WHERE department_id = ?');
            $employeeCount->execute([$id]);
            if ((int) $employeeCount->fetchColumn() > 0) {
                responseJson(['error' => 'Không thể xóa phòng ban đang có nhân viên. Hãy chuyển nhân viên sang phòng ban khác trước.'], 409);
            }

            $statement = $pdo->prepare('DELETE FROM departments WHERE id = ?');
            $statement->execute([$id]);
            if ($statement->rowCount() === 0) {
                responseJson(['error' => 'Không tìm thấy phòng ban cần xóa.'], 404);
            }
            responseJson(['ok' => true]);
        }
    }

    // =========================================================================
    // CHẤM CÔNG
    // =========================================================================

    if ($action === 'attendance') {
        $requester = requireRoles($pdo, ['admin', 'hr', 'manager']);

        if ($method === 'GET') {
            $employeeId = intValue($_GET['employee_id'] ?? 0);
            if ($requester['role'] === 'manager' && $employeeId > 0) {
                assertEmployeeScope($pdo, $requester, $employeeId);
            }
            $month = trim((string) ($_GET['month'] ?? ''));

            if ($month !== '' && !validMonth($month)) {
                responseJson(['error' => 'Tháng chấm công không hợp lệ.'], 422);
            }

            if ($employeeId > 0 && !employeeExists($pdo, $employeeId)) {
                responseJson(['error' => 'Nhân viên được chọn không tồn tại.'], 404);
            }

            if ($employeeId > 0 || $month !== '') {
                $conditions = [];
                $params = [];

                if ($employeeId > 0) {
                    $conditions[] = 'a.employee_id = ?';
                    $params[] = $employeeId;
                }

                if ($month !== '') {
                    [$monthStart, $monthEnd] = monthStartEnd($month);
                    $conditions[] = 'a.work_date >= ?';
                    $conditions[] = 'a.work_date < ?';
                    $params[] = $monthStart;
                    $params[] = $monthEnd;
                }

                if ($requester['role'] === 'manager') {
                    $conditions[] = 'e.department_id = ?';
                    $params[] = managerDepartmentId($pdo, $requester);
                }
                $where = $conditions ? 'WHERE ' . implode(' AND ', $conditions) : '';
                $statement = $pdo->prepare(
                    "SELECT a.*, e.code, e.full_name AS employee_name, e.base_salary,
                            w.id AS scheduled_shift_id, w.name AS shift_name,
                            w.start_time AS shift_start_time, w.end_time AS shift_end_time,
                            w.break_start AS shift_break_start, w.break_end AS shift_break_end,
                            w.break_minutes AS shift_break_minutes
                     FROM attendance a
                     JOIN employees e ON e.id = a.employee_id
                     LEFT JOIN work_schedule s ON s.employee_id = a.employee_id AND s.work_date = a.work_date
                     LEFT JOIN work_shifts w ON w.id = s.shift_id
                     $where
                     ORDER BY a.work_date ASC, a.id ASC",
                );
                $statement->execute($params);
                $rows = $statement->fetchAll();
                foreach ($rows as &$row) {
                    $row = attendanceDetails($row, (float) ($row['base_salary'] ?? 0));
                    if ($requester['role'] === 'manager') {
                        unset($row['base_salary'], $row['hourly_rate'], $row['regular_pay'], $row['overtime_pay']);
                    }
                }
                unset($row);
                responseJson($rows);
            }

            // Khi Manager không chọn bộ lọc, chỉ trả dữ liệu phòng ban được giao.
            if ($requester['role'] === 'manager') {
                $statement = $pdo->prepare('SELECT a.*, e.code, e.full_name AS employee_name, e.base_salary,
                     w.id AS scheduled_shift_id, w.name AS shift_name,
                     w.start_time AS shift_start_time, w.end_time AS shift_end_time,
                     w.break_start AS shift_break_start, w.break_end AS shift_break_end,
                     w.break_minutes AS shift_break_minutes
                     FROM attendance a JOIN employees e ON e.id = a.employee_id
                     LEFT JOIN work_schedule s ON s.employee_id = a.employee_id AND s.work_date = a.work_date
                     LEFT JOIN work_shifts w ON w.id = s.shift_id
                     WHERE e.department_id = ? ORDER BY a.work_date DESC, a.id DESC');
                $statement->execute([managerDepartmentId($pdo, $requester)]);
                $rows = array_map(static function (array $row): array {
                    $row = attendanceDetails($row, (float) ($row['base_salary'] ?? 0));
                    unset($row['base_salary'], $row['hourly_rate'], $row['regular_pay'], $row['overtime_pay']);
                    return $row;
                }, $statement->fetchAll());
                responseJson($rows);
            }
            // Tương thích với các màn hình cũ: khi không truyền bộ lọc, trả toàn bộ dữ liệu.
            $statement = $pdo->query(
                'SELECT a.*, e.code, e.full_name AS employee_name, e.base_salary,
                        w.id AS scheduled_shift_id, w.name AS shift_name,
                        w.start_time AS shift_start_time, w.end_time AS shift_end_time,
                        w.break_start AS shift_break_start, w.break_end AS shift_break_end,
                        w.break_minutes AS shift_break_minutes
                 FROM attendance a
                 JOIN employees e ON e.id = a.employee_id
                 LEFT JOIN work_schedule s ON s.employee_id = a.employee_id AND s.work_date = a.work_date
                 LEFT JOIN work_shifts w ON w.id = s.shift_id
                 ORDER BY a.work_date DESC, a.id DESC',
            );
            $rows = $statement->fetchAll();
            foreach ($rows as &$row) {
                $row = attendanceDetails($row, (float) ($row['base_salary'] ?? 0));
            }
            unset($row);
            responseJson($rows);
        }

        // Chỉ Admin và Manager có quyền sửa bản ghi chấm công đã tạo.
        // Backend bắt buộc kiểm tra quyền, không chỉ ẩn nút trên giao diện.
        if ($method === 'PUT') {
            requireRoles($pdo, ['admin', 'manager']);

            $body = requestBody();
            $id = intValue($body['id'] ?? 0);
            $employeeId = intValue($body['employee_id'] ?? 0);
            $workDate = trim((string) ($body['work_date'] ?? ''));
            $checkIn = normalizeNullableString($body['check_in'] ?? null, 8);
            $checkOut = normalizeNullableString($body['check_out'] ?? null, 8);
            $requestedStatus = (string) ($body['status'] ?? 'auto');
            $note = normalizeNullableString($body['note'] ?? null, 255);

            if ($id <= 0) {
                responseJson(['error' => 'Thiếu mã bản ghi chấm công cần sửa.'], 422);
            }

            $existingStatement = $pdo->prepare('SELECT * FROM attendance WHERE id = ? LIMIT 1');
            $existingStatement->execute([$id]);
            $oldAttendance = $existingStatement->fetch(PDO::FETCH_ASSOC);
            if (!$oldAttendance) {
                responseJson(['error' => 'Không tìm thấy bản ghi chấm công cần sửa.'], 404);
            }
            assertEmployeeScope($pdo, $requester, (int) $oldAttendance['employee_id']);
            assertEmployeeScope($pdo, $requester, $employeeId);
            $changeReason = trim((string) ($body['change_reason'] ?? ''));
            if (mb_strlen($changeReason) < 5 || mb_strlen($changeReason) > 500) {
                responseJson(['error' => 'Vui lòng nhập lý do sửa chấm công (từ 5 đến 500 ký tự).'], 422);
            }
            $oldMonth = substr((string) $oldAttendance['work_date'], 0, 7);
            $newMonth = substr($workDate, 0, 7);
            if (isMonthPayrollLocked($pdo, (int) $oldAttendance['employee_id'], $oldMonth)
                || isMonthPayrollLocked($pdo, $employeeId, $newMonth)) {
                if ($requester['role'] !== 'admin') {
                    responseJson(['error' => 'Kỳ lương đã khóa. Manager không thể sửa chấm công của kỳ này.'], 423);
                }
                // Admin có thể sửa công, nhưng bảng lương đã chốt vẫn giữ nguyên số tiền.
            }

            assertEmployeeScope($pdo, $requester, $employeeId);
            if (!employeeExists($pdo, $employeeId)) {
                responseJson(['error' => 'Nhân viên không tồn tại.'], 422);
            }
            if (!validDate($workDate)) {
                responseJson(['error' => 'Ngày chấm công không hợp lệ.'], 422);
            }
            if (!validTime($checkIn) || !validTime($checkOut)) {
                responseJson(['error' => 'Giờ vào/ra không hợp lệ.'], 422);
            }
            if (
                $checkIn !== null && $checkOut !== null
                && timeToSeconds($checkOut) < timeToSeconds($checkIn)
            ) {
                responseJson(['error' => 'Giờ ra không được sớm hơn giờ vào.'], 422);
            }
            if (!in_array($requestedStatus, ['auto', 'present', 'late', 'absent', 'leave'], true)) {
                responseJson(['error' => 'Trạng thái chấm công không hợp lệ.'], 422);
            }

            // Mỗi nhân viên chỉ có một bản ghi chấm công mỗi ngày.
            // Kiểm tra trùng trước để trả thông báo dễ hiểu thay vì lỗi SQL.
            $duplicateStatement = $pdo->prepare(
                'SELECT id FROM attendance
                 WHERE employee_id = ? AND work_date = ? AND id <> ?
                 LIMIT 1',
            );
            $duplicateStatement->execute([$employeeId, $workDate, $id]);
            if ($duplicateStatement->fetchColumn()) {
                responseJson(['error' => 'Nhân viên đã có bản ghi chấm công trong ngày này.'], 409);
            }

            $targetShift = attendanceShiftForDate($pdo, $employeeId, $workDate);
            $status = attendanceStatusFromInput($requestedStatus, $checkIn, $targetShift);

            // Cập nhật chấm công và ghi lịch sử trong cùng một transaction.
            $pdo->beginTransaction();
            try {
                $updateStatement = $pdo->prepare(
                    'UPDATE attendance SET employee_id = ?, work_date = ?, check_in = ?,
                     check_out = ?, status = ?, note = ? WHERE id = ?'
                );
                $updateStatement->execute([$employeeId, $workDate, $checkIn, $checkOut, $status, $note, $id]);
                $newAttendance = [
                    'id' => $id, 'employee_id' => $employeeId, 'work_date' => $workDate,
                    'check_in' => $checkIn, 'check_out' => $checkOut,
                    'status' => $status, 'note' => $note,
                ];
                $log = $pdo->prepare('INSERT INTO attendance_audit
                    (attendance_id, old_employee_id, new_employee_id, old_data, new_data, reason, changed_by)
                    VALUES (?, ?, ?, ?, ?, ?, ?)');
                $log->execute([
                    $id, $oldAttendance['employee_id'], $employeeId,
                    json_encode($oldAttendance, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                    json_encode($newAttendance, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                    $changeReason, (int) $requester['id'],
                ]);
                // Nếu chuyển ngày/nhân viên, cả kỳ cũ và mới đều phải đồng bộ.
                $affected = [
                    [(int) $oldAttendance['employee_id'], $oldMonth],
                    [$employeeId, $newMonth],
                ];
                $payrollSync = [];
                foreach (array_unique(array_map('json_encode', $affected)) as $pair) {
                    [$targetEmployee, $targetMonth] = json_decode($pair, true);
                    $payrollSync[] = syncDraftPayrollAfterAttendance($pdo, (int) $targetEmployee, (string) $targetMonth);
                }
                $pdo->commit();
            } catch (Throwable $exception) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $exception;
            }
            responseJson([
                'ok' => true,
                'message' => 'Đã lưu chấm công, nhật ký chỉnh sửa và đồng bộ các kỳ lương nháp.',
                'payroll_sync' => $payrollSync,
            ]);
        }

        if ($method === 'POST') {
            $body = requestBody();
            $employeeId = intValue($body['employee_id'] ?? 0);
            $workDate = (string) ($body['work_date'] ?? date('Y-m-d'));
            $checkIn = normalizeNullableString($body['check_in'] ?? null, 8);
            $checkOut = normalizeNullableString($body['check_out'] ?? null, 8);
            $status = (string) ($body['status'] ?? 'present');
            $note = normalizeNullableString($body['note'] ?? null, 255);
            assertEmployeeScope($pdo, $requester, $employeeId);

            if (!employeeExists($pdo, $employeeId)) {
                responseJson(['error' => 'Nhân viên không tồn tại.'], 422);
            }
            if (!validDate($workDate)) {
                responseJson(['error' => 'Ngày chấm công không hợp lệ.'], 422);
            }
            if (!validTime($checkIn) || !validTime($checkOut)) {
                responseJson(['error' => 'Giờ vào/ra không hợp lệ.'], 422);
            }
            if (
                $checkIn !== null && $checkOut !== null
                && timeToSeconds($checkOut) < timeToSeconds($checkIn)
            ) {
                responseJson(['error' => 'Giờ ra không được sớm hơn giờ vào.'], 422);
            }
            if (!in_array($status, ['auto', 'present', 'late', 'absent', 'leave'], true)) {
                responseJson(['error' => 'Trạng thái chấm công không hợp lệ.'], 422);
            }

            $targetShift = attendanceShiftForDate($pdo, $employeeId, $workDate);
            $status = attendanceStatusFromInput($status, $checkIn, $targetShift);

            if (isMonthPayrollLocked($pdo, $employeeId, substr($workDate, 0, 7)) && $requester['role'] !== 'admin') {
                errorResponse('Kỳ lương đã khóa; không thể thêm chấm công vào kỳ này.', 423);
            }
            $check = $pdo->prepare('SELECT id FROM attendance WHERE employee_id = ? AND work_date = ?');
            $check->execute([$employeeId, $workDate]);
            if ($check->fetchColumn()) {
                errorResponse('Bản ghi đã có. Hãy dùng chức năng Sửa kèm lý do để lưu nhật ký.', 409);
            }
            $pdo->beginTransaction();
            try {
                $statement = $pdo->prepare(
                    'INSERT INTO attendance (employee_id, work_date, check_in, check_out, status, note)
                     VALUES (?, ?, ?, ?, ?, ?)',
                );
                $statement->execute([$employeeId, $workDate, $checkIn, $checkOut, $status, $note]);
                $payrollSync = syncDraftPayrollAfterAttendance($pdo, $employeeId, substr($workDate, 0, 7));
                $pdo->commit();
            } catch (Throwable $exception) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $exception;
            }
            responseJson(['ok' => true, 'payroll_sync' => $payrollSync]);
        }
    }

    // =========================================================================
    // NGHỈ PHÉP
    // =========================================================================

    if ($action === 'leaves') {
        $requester = requireAuth($pdo);
        $role = $requester['role'];

        if ($method === 'GET') {
            if ($role === 'employee') {
                $employee = employeeForCurrentUser($pdo, $requester);
                if (!$employee) {
                    responseJson(['error' => 'Tài khoản nhân viên chưa được liên kết.'], 422);
                }
                $statement = $pdo->prepare(
                    'SELECT l.*, e.full_name AS employee_name, e.code
                     FROM leaves l
                     JOIN employees e ON e.id = l.employee_id
                     WHERE l.employee_id = ?
                     ORDER BY l.id DESC',
                );
                $statement->execute([(int) $employee['id']]);
            } else {
                requireRoles($pdo, ['admin', 'hr', 'manager']);
                if ($role === 'manager') {
                    $statement = $pdo->prepare('SELECT l.*, e.full_name AS employee_name, e.code
                        FROM leaves l JOIN employees e ON e.id = l.employee_id
                        WHERE e.department_id = ? ORDER BY l.id DESC');
                    $statement->execute([managerDepartmentId($pdo, $requester)]);
                    responseJson($statement->fetchAll());
                }
                $statement = $pdo->query(
                    'SELECT l.*, e.full_name AS employee_name, e.code
                     FROM leaves l
                     JOIN employees e ON e.id = l.employee_id
                     ORDER BY l.id DESC',
                );
            }
            responseJson($statement->fetchAll());
        }

        if ($method === 'POST') {
            $body = requestBody();
            $employeeId = intValue($body['employee_id'] ?? 0);

            if ($role === 'employee') {
                $employee = employeeForCurrentUser($pdo, $requester);
                if (!$employee) {
                    responseJson(['error' => 'Tài khoản nhân viên chưa được liên kết.'], 422);
                }
                $employeeId = (int) $employee['id'];
            } else {
                requireRoles($pdo, ['admin', 'hr', 'manager']);
            }

            assertEmployeeScope($pdo, $requester, $employeeId);
            if (!employeeExists($pdo, $employeeId)) {
                responseJson(['error' => 'Nhân viên không tồn tại.'], 422);
            }

            $fromDate = (string) ($body['from_date'] ?? '');
            $toDate = (string) ($body['to_date'] ?? '');
            $days = floatValue($body['days'] ?? 0);
            $type = trim((string) ($body['type'] ?? 'Nghỉ phép'));

            if (!validDate($fromDate) || !validDate($toDate) || $toDate < $fromDate) {
                responseJson(['error' => 'Khoảng thời gian nghỉ không hợp lệ.'], 422);
            }

            $calendarDays = ((strtotime($toDate) - strtotime($fromDate)) / 86400) + 1;
            if ($days <= 0 || $days > $calendarDays) {
                responseJson(['error' => 'Số ngày nghỉ không hợp lệ.'], 422);
            }

            if ($type === '') {
                responseJson(['error' => 'Vui lòng chọn loại nghỉ.'], 422);
            }

            $statement = $pdo->prepare(
                "INSERT INTO leaves
                    (employee_id, type, from_date, to_date, days, reason, status)
                 VALUES (?, ?, ?, ?, ?, ?, 'pending')",
            );
            $statement->execute([
                $employeeId,
                mb_substr($type, 0, 50),
                $fromDate,
                $toDate,
                $days,
                normalizeNullableString($body['reason'] ?? null, 1000),
            ]);

            responseJson(['ok' => true, 'id' => (int) $pdo->lastInsertId()], 201);
        }

        if ($method === 'PUT') {
            requireRoles($pdo, ['admin', 'hr', 'manager']);
            $body = requestBody();
            $id = intValue($body['id'] ?? 0);
            $status = (string) ($body['status'] ?? '');
            assertLeaveScope($pdo, $requester, $id);

            if ($id <= 0 || !in_array($status, ['approved', 'rejected'], true)) {
                responseJson(['error' => 'Dữ liệu duyệt nghỉ không hợp lệ.'], 422);
            }

            $statement = $pdo->prepare(
                'UPDATE leaves
                 SET status = ?, approved_by = ?, approved_at = NOW()
                 WHERE id = ? AND status = \'pending\'',
            );
            $statement->execute([$status, currentUserId(), $id]);

            if ($statement->rowCount() === 0) {
                $check = $pdo->prepare('SELECT id, status FROM leaves WHERE id = ? LIMIT 1');
                $check->execute([$id]);
                $leave = $check->fetch();
                if (!$leave) {
                    responseJson(['error' => 'Không tìm thấy đơn nghỉ.'], 404);
                }
                responseJson(['error' => 'Đơn nghỉ này đã được xử lý trước đó.'], 409);
            }

            responseJson(['ok' => true]);
        }
    }

    // =========================================================================
    // THAO TÁC NHANH TRẠNG THÁI BẢNG LƯƠNG
    // Chỉ Admin và HR được duyệt hoặc xác nhận đã trả lương.
    // Quy trình hợp lệ: nháp/chờ duyệt -> đã duyệt -> đã trả.
    // =========================================================================

    // =========================================================================
    // CA LÀM VIỆC VÀ LỊCH LÀM: cấu hình khung ca, khung nghỉ và phân ca.
    // Bộ tính công tuần 4 sử dụng ca được phân; ngày chưa phân ca dùng ca mặc định.
    // =========================================================================
    if ($action === 'work-shifts') {
        $requester = requireAuth($pdo);
        if ($method === 'GET') {
            $stmt = $pdo->query('SELECT * FROM work_shifts ORDER BY active DESC, start_time, code');
            responseJson($stmt->fetchAll());
        }
        requireRoles($pdo, ['admin', 'hr']);
        $body = requestBody();
        if ($method === 'POST' || $method === 'PUT') {
            $code = strtoupper(trim((string) ($body['code'] ?? '')));
            $name = trim((string) ($body['name'] ?? ''));
            $start = trim((string) ($body['start_time'] ?? ''));
            $end = trim((string) ($body['end_time'] ?? ''));
            $breakMode = intValue($body['break_mode'] ?? 1);
            $breakStart = normalizeNullableString($body['break_start'] ?? null, 8);
            $breakEnd = normalizeNullableString($body['break_end'] ?? null, 8);
            $active = intValue($body['active'] ?? 1) ? 1 : 0;
            if (!in_array($breakMode, [0, 1], true)) {
                errorResponse('Chế độ nghỉ giữa ca không hợp lệ.', 422);
            }
            if ($breakMode === 0) {
                $breakStart = null;
                $breakEnd = null;
            }
            $startSeconds = timeToSeconds($start);
            $endSeconds = timeToSeconds($end);
            if (!preg_match('/^[A-Z0-9_-]{2,30}$/', $code) || mb_strlen($name) < 2 || mb_strlen($name) > 100
                || $startSeconds === null || $endSeconds === null || $endSeconds <= $startSeconds) {
                errorResponse('Ca làm không hợp lệ. Tuần 4 chỉ hỗ trợ ca bắt đầu và kết thúc trong cùng ngày.', 422);
            }
            if ($breakMode === 1 && ($breakStart === null || $breakEnd === null)) {
                errorResponse('Ca đã bật nghỉ giữa ca: cần nhập cả giờ bắt đầu và giờ kết thúc nghỉ.', 422);
            }
            $break = 0;
            if ($breakMode === 1 && $breakStart !== null && $breakEnd !== null) {
                $breakStartSeconds = timeToSeconds($breakStart);
                $breakEndSeconds = timeToSeconds($breakEnd);
                if ($breakStartSeconds === null || $breakEndSeconds === null
                    || $breakEndSeconds <= $breakStartSeconds
                    || $breakStartSeconds < $startSeconds || $breakEndSeconds > $endSeconds) {
                    errorResponse('Khoảng nghỉ phải hợp lệ và nằm hoàn toàn trong thời gian ca làm.', 422);
                }
                $break = (int) floor(($breakEndSeconds - $breakStartSeconds) / 60);
            }
            try {
                if ($method === 'POST') {
                    $stmt = $pdo->prepare('INSERT INTO work_shifts
                        (code,name,start_time,end_time,break_start,break_end,break_minutes,active)
                        VALUES (?,?,?,?,?,?,?,?)');
                    $stmt->execute([$code,$name,$start,$end,$breakStart,$breakEnd,$break,$active]);
                    responseJson(['ok' => true, 'message' => 'Đã tạo ca làm.']);
                }

                $id = intValue($body['id'] ?? 0);
                if ($id <= 0) errorResponse('Thiếu ID ca làm.', 422);
                $pdo->beginTransaction();
                try {
                    $stmt = $pdo->prepare('UPDATE work_shifts
                        SET code=?,name=?,start_time=?,end_time=?,break_start=?,break_end=?,break_minutes=?,active=?
                        WHERE id=?');
                    $stmt->execute([$code,$name,$start,$end,$breakStart,$breakEnd,$break,$active,$id]);
                    if (!$stmt->rowCount()) {
                        $check = $pdo->prepare('SELECT id FROM work_shifts WHERE id=?');
                        $check->execute([$id]);
                        if (!$check->fetchColumn()) {
                            if ($pdo->inTransaction()) $pdo->rollBack();
                            errorResponse('Ca làm không tồn tại.', 404);
                        }
                    }

                    // Cập nhật cấu hình ca có thể ảnh hưởng đến nhiều kỳ Nháp đã có chấm công.
                    $affectedStatement = $pdo->prepare(
                        "SELECT DISTINCT a.employee_id, DATE_FORMAT(a.work_date, '%Y-%m') AS pay_month
                         FROM work_schedule s
                         INNER JOIN attendance a
                           ON a.employee_id = s.employee_id AND a.work_date = s.work_date
                         WHERE s.shift_id = ?"
                    );
                    $affectedStatement->execute([$id]);
                    $payrollSync = [];
                    foreach ($affectedStatement->fetchAll(PDO::FETCH_ASSOC) as $affectedRow) {
                        $payrollSync[] = syncDraftPayrollAfterAttendance(
                            $pdo,
                            (int) $affectedRow['employee_id'],
                            (string) $affectedRow['pay_month'],
                        );
                    }
                    $pdo->commit();
                } catch (Throwable $exception) {
                    if ($pdo->inTransaction()) $pdo->rollBack();
                    throw $exception;
                }
                responseJson(['ok' => true, 'message' => 'Đã cập nhật ca và đồng bộ các kỳ lương Nháp bị ảnh hưởng.', 'payroll_sync' => $payrollSync]);
            } catch (PDOException $e) {
                if (($e->errorInfo[1] ?? 0) == 1062) errorResponse('Mã ca làm đã tồn tại.', 409);
                throw $e;
            }
        }
        errorResponse('Phương thức không được hỗ trợ.', 405);
    }

    if ($action === 'work-schedule') {
        $requester = requireAuth($pdo);
        if ($method === 'GET') {
            $month = trim((string) ($_GET['month'] ?? currentBusinessMonth()));
            if (!validMonth($month)) errorResponse('Tháng lịch làm không hợp lệ.', 422);
            $employeeId = intValue($_GET['employee_id'] ?? 0);
            if ($requester['role'] === 'employee') {
                $employee = employeeForCurrentUser($pdo, $requester);
                if (!$employee) errorResponse('Tài khoản chưa được liên kết nhân viên.', 403);
                $employeeId = (int) $employee['id'];
            } elseif ($requester['role'] === 'manager') {
                $departmentId = managerDepartmentId($pdo, $requester);
                if ($employeeId) assertEmployeeScope($pdo,$requester,$employeeId);
            }
            [$start,$end] = monthStartEnd($month);
            $params = [$start,$end];
            $conditions = ['s.work_date >= ?', 's.work_date < ?'];
            if ($employeeId > 0) {
                $conditions[] = 's.employee_id = ?';
                $params[] = $employeeId;
            }
            if ($requester['role'] === 'manager') {
                $conditions[] = 'e.department_id = ?';
                $params[] = $departmentId;
            }
            $where = implode(' AND ', $conditions);
            $stmt = $pdo->prepare("SELECT s.*, e.code AS employee_code, e.full_name AS employee_name,
                  w.code AS shift_code, w.name AS shift_name, w.start_time, w.end_time,
                  w.break_start, w.break_end, w.break_minutes
                  FROM work_schedule s JOIN employees e ON e.id=s.employee_id
                  JOIN work_shifts w ON w.id=s.shift_id WHERE $where
                  ORDER BY s.work_date, e.code");
            $stmt->execute($params);
            responseJson($stmt->fetchAll());
        }
        requireRoles($pdo, ['admin','hr','manager']);
        if ($method === 'POST' || $method === 'PUT') {
            $body = requestBody();
            $employeeId = intValue($body['employee_id'] ?? 0);
            $shiftId = intValue($body['shift_id'] ?? 0);
            $date = trim((string) ($body['work_date'] ?? ''));
            assertEmployeeScope($pdo, $requester, $employeeId);
            if (!employeeExists($pdo,$employeeId) || !validDate($date) || $shiftId<=0) {
                errorResponse('Vui lòng chọn đúng nhân viên, ngày và ca làm.', 422);
            }
            $check = $pdo->prepare('SELECT id, name, start_time, end_time, break_start, break_end, break_minutes
                FROM work_shifts WHERE id=? AND active=1');
            $check->execute([$shiftId]);
            $shiftConfig = $check->fetch(PDO::FETCH_ASSOC);
            if (!$shiftConfig) errorResponse('Ca làm không tồn tại hoặc đã ngừng dùng.', 422);
            $shiftValidation = hrflowCalculateStandardShift(null, null, 'present', [
                'start_time' => $shiftConfig['start_time'],
                'end_time' => $shiftConfig['end_time'],
                'break_start' => $shiftConfig['break_start'],
                'break_end' => $shiftConfig['break_end'],
                'break_minutes' => $shiftConfig['break_minutes'],
            ]);
            if (!$shiftValidation['is_valid']) {
                errorResponse('Không thể phân ca vì cấu hình ca chưa hợp lệ: ' . $shiftValidation['error_message'], 422);
            }
            $note = normalizeNullableString($body['note'] ?? null,255);
            $toDate = trim((string) ($body['to_date'] ?? $date));
            $skipWeekends = !empty($body['skip_weekends']);
            if (!validDate($toDate) || $toDate < $date) {
                errorResponse('Khoảng thời gian phân ca không hợp lệ.', 422);
            }
            $from = new DateTimeImmutable($date);
            $to = new DateTimeImmutable($toDate);
            if ((int) $from->diff($to)->days > 30) {
                errorResponse('Mỗi lần chỉ phân ca tối đa 31 ngày.', 422);
            }
            $stmt = $pdo->prepare('INSERT INTO work_schedule
                (employee_id,work_date,shift_id,note,assigned_by) VALUES (?,?,?,?,?)
                ON DUPLICATE KEY UPDATE shift_id=VALUES(shift_id),note=VALUES(note),
                  assigned_by=VALUES(assigned_by)');
            $assigned = 0;
            $affectedMonths = [];
            $pdo->beginTransaction();
            try {
                for ($day = $from; $day <= $to; $day = $day->modify('+1 day')) {
                    if ($skipWeekends && (int) $day->format('N') >= 6) continue;
                    $workDate = $day->format('Y-m-d');
                    $stmt->execute([$employeeId,$workDate,$shiftId,$note,(int)$requester['id']]);
                    $affectedMonths[substr($workDate, 0, 7)] = true;
                    $assigned++;
                }
                $payrollSync = [];
                foreach (array_keys($affectedMonths) as $affectedMonth) {
                    $payrollSync[] = syncDraftPayrollAfterAttendance($pdo, $employeeId, $affectedMonth);
                }
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $e;
            }
            responseJson(['ok'=>true, 'message'=>"Đã phân công $assigned ngày làm việc và đồng bộ kỳ lương Nháp bị ảnh hưởng.", 'assigned_days'=>$assigned, 'payroll_sync'=>$payrollSync]);
        }
        if ($method === 'DELETE') {
            $id = intValue($_GET['id'] ?? 0);
            $stmt = $pdo->prepare('SELECT employee_id, work_date FROM work_schedule WHERE id=?');
            $stmt->execute([$id]);
            $schedule = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$schedule) errorResponse('Không tìm thấy lịch làm.',404);
            $employeeId = (int) $schedule['employee_id'];
            assertEmployeeScope($pdo,$requester,$employeeId);
            $pdo->beginTransaction();
            try {
                $delete = $pdo->prepare('DELETE FROM work_schedule WHERE id=?');
                $delete->execute([$id]);
                $payrollSync = syncDraftPayrollAfterAttendance($pdo, $employeeId, substr((string) $schedule['work_date'], 0, 7));
                $pdo->commit();
            } catch (Throwable $exception) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $exception;
            }
            responseJson(['ok'=>true, 'payroll_sync'=>$payrollSync]);
        }
        errorResponse('Phương thức không được hỗ trợ.',405);
    }

    if ($action === 'payroll-unlock') {
        $requester = requireRoles($pdo, ['admin']);
        if ($method !== 'POST') errorResponse('Phương thức không hợp lệ.', 405);
        $body = requestBody();
        $id = intValue($body['id'] ?? 0);
        $reason = trim((string) ($body['reason'] ?? ''));
        if ($id <= 0 || mb_strlen($reason) < 8 || mb_strlen($reason) > 500) {
            errorResponse('Cần chọn bảng lương và nhập lý do mở khóa (8–500 ký tự).', 422);
        }
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM payroll WHERE id = ? FOR UPDATE');
            $stmt->execute([$id]);
            $old = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$old) {
                $pdo->rollBack();
                errorResponse('Không tìm thấy bảng lương.', 404);
            }
            if (!payrollIsLocked($old)) {
                $pdo->rollBack();
                errorResponse('Bảng lương này chưa bị khóa.', 409);
            }
            $log = $pdo->prepare('INSERT INTO payroll_audit
                (payroll_id, actor_id, action_name, old_status, note, old_snapshot)
                VALUES (?, ?, ?, ?, ?, ?)');
            $log->execute([
                $id, (int) $requester['id'], 'unlock', $old['status'], $reason,
                json_encode($old, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            ]);
            // Mở khóa chuyển về nháp và yêu cầu duyệt lại trước khi chi trả.
            $update = $pdo->prepare("UPDATE payroll SET status='draft', locked_at=NULL,
                locked_by=NULL WHERE id=?");
            $update->execute([$id]);
            $pdo->commit();
            responseJson(['ok' => true, 'message' => 'Đã mở khóa. Bảng lương trở về nháp để Admin chỉnh sửa và duyệt lại.']);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    if ($action === 'attendance-history' && $method === 'GET') {
        $requester = requireRoles($pdo, ['admin', 'hr', 'manager']);
        $employeeId = intValue($_GET['employee_id'] ?? 0);
        $month = trim((string) ($_GET['month'] ?? ''));
        if ($employeeId <= 0 || !validMonth($month)) errorResponse('Thiếu nhân viên/tháng cần tra cứu.', 422);
        assertEmployeeScope($pdo, $requester, $employeeId);
        [$start, $end] = monthStartEnd($month);
        $stmt = $pdo->prepare('SELECT h.*, u.username AS changed_by_username, u.full_name AS changed_by_name
            FROM attendance_audit h LEFT JOIN users u ON u.id = h.changed_by
            WHERE (h.old_employee_id = ? OR h.new_employee_id = ?)
              AND (JSON_UNQUOTE(JSON_EXTRACT(h.old_data, "$.work_date")) >= ?
              AND JSON_UNQUOTE(JSON_EXTRACT(h.old_data, "$.work_date")) < ?
              OR JSON_UNQUOTE(JSON_EXTRACT(h.new_data, "$.work_date")) >= ?
              AND JSON_UNQUOTE(JSON_EXTRACT(h.new_data, "$.work_date")) < ?)
            ORDER BY h.changed_at DESC, h.id DESC LIMIT 250');
        $stmt->execute([$employeeId, $employeeId, $start, $end, $start, $end]);
        responseJson($stmt->fetchAll());
    }

    if ($action === 'payroll-status') {
        requireRoles($pdo, ['admin', 'hr']);

        if ($method !== 'POST') {
            responseJson(['error' => 'Phương thức không được hỗ trợ.'], 405);
        }

        $body = requestBody();
        $id = intValue($body['id'] ?? 0);
        $nextStatus = trim((string) ($body['status'] ?? ''));

        if ($id <= 0) {
            responseJson(['error' => 'Thiếu mã bảng lương.'], 422);
        }
        if (!in_array($nextStatus, ['approved', 'paid'], true)) {
            responseJson(['error' => 'Trạng thái cần cập nhật không hợp lệ.'], 422);
        }

        $pdo->beginTransaction();
        try {
            $check = $pdo->prepare(
                'SELECT * FROM payroll WHERE id = ? LIMIT 1 FOR UPDATE'
            );
            $check->execute([$id]);
            $payroll = $check->fetch();

            if (!$payroll) {
                $pdo->rollBack();
                responseJson(['error' => 'Không tìm thấy bảng lương.'], 404);
            }

            $currentStatus = strtolower(trim((string) $payroll['status']));
            if ($nextStatus === 'approved') {
                if ($currentStatus === 'approved') {
                    $pdo->commit();
                    responseJson([
                        'ok' => true,
                        'status' => 'approved',
                        'message' => 'Bảng lương này đã được duyệt trước đó.',
                    ]);
                }
                if ($currentStatus === 'paid') {
                    $pdo->rollBack();
                    responseJson(['error' => 'Bảng lương đã trả, không thể duyệt lại.'], 409);
                }
                if (!in_array($currentStatus, ['draft', 'pending'], true)) {
                    $pdo->rollBack();
                    responseJson(['error' => 'Chỉ có thể duyệt bảng lương đang ở trạng thái nháp hoặc chờ duyệt.'], 409);
                }
            } else {
                if ($currentStatus === 'paid') {
                    $pdo->commit();
                    responseJson([
                        'ok' => true,
                        'status' => 'paid',
                        'message' => 'Bảng lương này đã được đánh dấu là đã trả trước đó.',
                    ]);
                }
                if ($currentStatus !== 'approved') {
                    $pdo->rollBack();
                    responseJson(['error' => 'Vui lòng duyệt bảng lương trước khi đánh dấu đã trả lương.'], 409);
                }
            }

            // Chốt số tiền theo giờ làm thực tế tại thời điểm duyệt hoặc xác nhận trả lương.
            if ($nextStatus === 'approved') {
                $calculated = payrollRowWithOvertime($pdo, $payroll);
                $update = $pdo->prepare('UPDATE payroll
                    SET status = ?, net_salary = ?, locked_at = NOW(), locked_by = ?,
                        locked_regular_minutes = ?, locked_regular_pay = ?,
                        locked_overtime_minutes = ?, locked_overtime_pay = ?
                    WHERE id = ? AND status = ?');
                $update->execute([
                    $nextStatus, $calculated['net_salary'], currentUserId(),
                    $calculated['regular_minutes'], $calculated['regular_pay'],
                    $calculated['overtime_minutes'], $calculated['overtime_pay'],
                    $id, $currentStatus,
                ]);
            } else {
                // Trạng thái Đã trả giữ nguyên các con số đã chốt khi duyệt.
                $update = $pdo->prepare('UPDATE payroll SET status = ? WHERE id = ? AND status = ?');
                $update->execute([$nextStatus, $id, $currentStatus]);
            }
            if ($update->rowCount() !== 1) {
                $pdo->rollBack();
                responseJson(['error' => 'Trạng thái bảng lương đã thay đổi. Hãy tải lại danh sách và thử lại.'], 409);
            }

            $pdo->commit();
            responseJson([
                'ok' => true,
                'id' => $id,
                'status' => $nextStatus,
                'message' => $nextStatus === 'approved' ? 'Đã duyệt bảng lương.' : 'Đã cập nhật trạng thái đã trả lương.',
            ]);
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        }
    }

    // =========================================================================
    // LƯƠNG CÁ NHÂN CỦA HR VÀ MANAGER
    // Chỉ tra cứu qua employee_id của tài khoản đã xác thực, không nhận ID từ URL.
    // =========================================================================

    if ($action === 'my-payroll') {
        $requester = requireRoles($pdo, ['hr', 'manager']);
        if ($method !== 'GET') {
            responseJson(['error' => 'Chỉ hỗ trợ xem lương cá nhân.'], 405);
        }

        $employee = employeeForCurrentUser($pdo, $requester);
        if (!$employee) {
            // Tài khoản HR/Manager có thể chưa được liên kết; tránh làm hỏng màn hình quản trị.
            responseJson(['linked' => false, 'employee' => null, 'rows' => []]);
        }

        // Chỉ tạo và đồng bộ bảng lương nháp của chính tài khoản, không đụng tới lương người khác.
        $currentMonth = currentBusinessMonth();
        ensureMonthlyPayroll($pdo, $currentMonth, (int) $employee['id']);
        $currentSync = syncDraftPayrollAfterAttendance($pdo, (int) $employee['id'], $currentMonth);

        $statement = $pdo->prepare(
            'SELECT p.*, e.code, e.full_name, d.name AS dept_name
             FROM payroll p
             JOIN employees e ON e.id = p.employee_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE p.employee_id = ?
             ORDER BY p.pay_month DESC',
        );
        $statement->execute([(int) $employee['id']]);
        $rows = $statement->fetchAll();
        foreach ($rows as &$row) {
            $row = payrollRowWithOvertime($pdo, $row);
        }
        unset($row);

        // Lương tạm tính theo công mới nhất là một dữ liệu RIÊNG, không ghi đè kỳ đã chốt.
        $currentRow = null;
        foreach ($rows as $row) {
            if ((string) ($row['pay_month'] ?? '') === $currentMonth) {
                $currentRow = $row;
                break;
            }
        }
        $base = (float) ($currentRow['base_salary'] ?? $employee['base_salary']);
        $summary = monthlyHourlySummary($pdo, (int) $employee['id'], $currentMonth, $base);
        $projectedNet = round(
            (float) $summary['regular_pay'] + (float) $summary['overtime_pay']
            + (float) ($currentRow['allowance'] ?? 0) + (float) ($currentRow['bonus'] ?? 0)
            - (float) ($currentRow['deduction'] ?? 0),
            0
        );

        responseJson([
            'linked' => true,
            'employee' => [
                'id' => (int) $employee['id'],
                'code' => $employee['code'],
                'full_name' => $employee['full_name'],
            ],
            'rows' => $rows,
            'current_projection' => [
                'month' => $currentMonth,
                'net_salary' => $projectedNet,
                'regular_hours' => $summary['regular_hours'],
                'regular_pay' => $summary['regular_pay'],
                'overtime_hours' => $summary['overtime_hours'],
                'overtime_pay' => $summary['overtime_pay'],
                'payroll_locked' => $currentRow ? payrollIsLocked($currentRow) : false,
                'sync_status' => $currentSync['status'],
            ],
        ]);
    }

    // =========================================================================
    // BẢNG LƯƠNG
    // =========================================================================

    if ($action === 'payroll') {
        $requester = requireAuth($pdo);

        if ($method === 'GET') {
            if ($requester['role'] === 'employee') {
                $employee = employeeForCurrentUser($pdo, $requester);
                if (!$employee) {
                    responseJson(['error' => 'Tài khoản nhân viên chưa được liên kết.'], 422);
                }

                ensureMonthlyPayroll($pdo, currentBusinessMonth(), (int) $employee['id']);

                $statement = $pdo->prepare(
                    'SELECT p.*, e.code, e.full_name, d.name AS dept_name
                     FROM payroll p
                     JOIN employees e ON e.id = p.employee_id
                     LEFT JOIN departments d ON d.id = e.department_id
                     WHERE p.employee_id = ?
                     ORDER BY p.pay_month DESC',
                );
                $statement->execute([(int) $employee['id']]);
            } else {
                requireRoles($pdo, ['admin', 'hr']);
                ensureMonthlyPayroll($pdo, currentBusinessMonth());

                $statement = $pdo->query(
                    'SELECT p.*, e.code, e.full_name, d.name AS dept_name
                     FROM payroll p
                     JOIN employees e ON e.id = p.employee_id
                     LEFT JOIN departments d ON d.id = e.department_id
                     ORDER BY p.pay_month DESC, e.code',
                );
            }

            $rows = $statement->fetchAll();
            foreach ($rows as &$row) {
                // Tự chữa bảng lương nháp cũ chưa đồng bộ; kỳ đã chốt không sửa.
                if (!payrollIsLocked($row) && (string) ($row['status'] ?? '') === 'draft') {
                    syncDraftPayrollAfterAttendance($pdo, (int) $row['employee_id'], (string) $row['pay_month']);
                }
                $row = payrollRowWithOvertime($pdo, $row);
            }
            unset($row);
            responseJson($rows);
        }

        requireRoles($pdo, ['admin']);
        $body = requestBody();

        if ($method === 'POST' || $method === 'PUT') {
            $employeeId = intValue($body['employee_id'] ?? 0);
            $payMonth = trim((string) ($body['pay_month'] ?? ''));
            $base = max(0, floatValue($body['base_salary'] ?? 0));
            $allowance = max(0, floatValue($body['allowance'] ?? 0));
            $bonus = max(0, floatValue($body['bonus'] ?? 0));
            $deduction = max(0, floatValue($body['deduction'] ?? 0));
            $status = 'draft'; // Chỉ nút duyệt mới được chuyển sang đã duyệt/đã trả.

            if (!employeeExists($pdo, $employeeId)) {
                responseJson(['error' => 'Nhân viên không tồn tại.'], 422);
            }
            if (!validMonth($payMonth)) {
                responseJson(['error' => 'Tháng lương không hợp lệ.'], 422);
            }
            // Khi thêm/sửa bảng lương, lưu tiền thực lĩnh dựa trên giờ làm thực tế.
            $summary = monthlyHourlySummary($pdo, $employeeId, $payMonth, $base);
            $net = (float) $summary['regular_pay']
                + $allowance + $bonus + (float) $summary['overtime_pay'] - $deduction;

            if ($method === 'PUT') {
                $id = intValue($body['id'] ?? 0);
                if ($id <= 0) {
                    responseJson(['error' => 'Thiếu mã bảng lương cần sửa.'], 422);
                }

                $exists = $pdo->prepare('SELECT id, locked_at, status FROM payroll WHERE id = ? LIMIT 1');
                $exists->execute([$id]);
                $target = $exists->fetch();
                if (!$target) {
                    responseJson(['error' => 'Không tìm thấy bảng lương cần sửa.'], 404);
                }
                if (payrollIsLocked($target)) {
                    responseJson(['error' => 'Bảng lương đã khóa. Admin phải mở khóa trước khi sửa.'], 423);
                }

                $duplicate = $pdo->prepare(
                    'SELECT id FROM payroll WHERE employee_id = ? AND pay_month = ? AND id <> ? LIMIT 1',
                );
                $duplicate->execute([$employeeId, $payMonth, $id]);
                if ($duplicate->fetch()) {
                    responseJson(['error' => 'Nhân viên đã có bảng lương cho tháng này.'], 409);
                }

                $statement = $pdo->prepare(
                    'UPDATE payroll
                     SET employee_id = ?, pay_month = ?, base_salary = ?, allowance = ?,
                         bonus = ?, deduction = ?, net_salary = ?, status = ?
                     WHERE id = ? AND status = \'draft\' AND locked_at IS NULL',
                );
                $statement->execute([
                    $employeeId, $payMonth, $base, $allowance,
                    $bonus, $deduction, $net, $status, $id,
                ]);
                if ($statement->rowCount() === 0) {
                    $check = $pdo->prepare('SELECT status,locked_at FROM payroll WHERE id=?');
                    $check->execute([$id]);
                    if (payrollIsLocked($check->fetch() ?: [])) {
                        errorResponse('Bảng lương vừa được duyệt/khóa. Tải lại dữ liệu.', 423);
                    }
                }
                responseJson(['ok' => true]);
            }

            $duplicate = $pdo->prepare(
                'SELECT id FROM payroll WHERE employee_id = ? AND pay_month = ? LIMIT 1',
            );
            $duplicate->execute([$employeeId, $payMonth]);
            if ($duplicate->fetchColumn()) {
                responseJson([
                    'error' => 'Bảng lương của nhân viên trong tháng này đã tồn tại hoặc được tạo tự động. Hãy dùng nút Sửa trên dòng bảng lương hoặc chọn tháng khác.',
                ], 409);
            }

            $statement = $pdo->prepare(
                'INSERT INTO payroll
                    (employee_id, pay_month, base_salary, allowance, bonus, deduction, net_salary, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            );
            $statement->execute([
                $employeeId, $payMonth, $base, $allowance,
                $bonus, $deduction, $net, $status,
            ]);

            responseJson(['ok' => true, 'id' => (int) $pdo->lastInsertId()], 201);
        }
    }

    // =========================================================================
    // TÀI KHOẢN
    // =========================================================================

    if ($action === 'users') {
        requireRoles($pdo, ['admin']);

        if ($method === 'GET') {
            $statement = $pdo->query(
                'SELECT u.id, u.username, u.full_name, u.role, u.active,
                        u.employee_id, e.code AS employee_code, e.full_name AS employee_full_name,
                        e.email AS employee_email, u.created_at
                 FROM users u
                 LEFT JOIN employees e ON e.id = u.employee_id
                 ORDER BY u.id DESC',
            );
            responseJson($statement->fetchAll());
        }

        $body = requestBody();

        if ($method === 'POST' || $method === 'PUT') {
            $id = intValue($body['id'] ?? 0);
            $username = trim((string) ($body['username'] ?? ''));
            $fullName = trim((string) ($body['full_name'] ?? ''));
            $password = (string) ($body['password'] ?? '');
            $role = (string) ($body['role'] ?? 'employee');
            $employeeId = intValue($body['employee_id'] ?? 0) ?: null;
            $active = (int) ($body['active'] ?? 1) === 1 ? 1 : 0;

            if (!preg_match('/^[A-Za-z0-9_.-]{3,50}$/', $username)) {
                responseJson(['error' => 'Tên tài khoản phải gồm 3-50 ký tự: chữ, số, _, -, .'], 422);
            }
            if ($fullName === '') {
                responseJson(['error' => 'Họ tên là bắt buộc.'], 422);
            }
            if (!in_array($role, ['admin', 'hr', 'manager', 'employee'], true)) {
                responseJson(['error' => 'Vai trò không hợp lệ.'], 422);
            }
            if ($method === 'POST' && strlen($password) < 6) {
                responseJson(['error' => 'Mật khẩu phải có ít nhất 6 ký tự.'], 422);
            }
            if ($method === 'PUT' && $id <= 0) {
                responseJson(['error' => 'Thiếu mã tài khoản cần sửa.'], 422);
            }

            // Tài khoản nhân viên phải liên kết một hồ sơ nhân viên có thật.
            // HR, Manager, Admin có thể liên kết hồ sơ nhưng quyền vẫn do vai trò xác định.
            if ($role === 'employee' && !$employeeId) {
                responseJson(['error' => 'Tài khoản Employee bắt buộc phải liên kết với hồ sơ nhân viên.'], 422);
            }

            if ($employeeId !== null) {
                if (!employeeExists($pdo, $employeeId)) {
                    responseJson(['error' => 'Hồ sơ nhân viên được chọn không tồn tại.'], 422);
                }

                $linked = $pdo->prepare(
                    'SELECT id FROM users WHERE employee_id = ? AND id <> ? LIMIT 1',
                );
                $linked->execute([$employeeId, $id]);
                if ($linked->fetch()) {
                    responseJson(['error' => 'Hồ sơ nhân viên này đã được liên kết với tài khoản khác.'], 409);
                }
            }

            $duplicate = $pdo->prepare('SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1');
            $duplicate->execute([$username, $id]);
            if ($duplicate->fetch()) {
                responseJson(['error' => 'Tên tài khoản đã tồn tại.'], 409);
            }

            if ($method === 'POST') {
                $statement = $pdo->prepare(
                    'INSERT INTO users (username, password_hash, full_name, role, employee_id, active)
                     VALUES (?, ?, ?, ?, ?, ?)',
                );
                $statement->execute([
                    $username,
                    password_hash($password, PASSWORD_DEFAULT),
                    $fullName,
                    $role,
                    $employeeId,
                    $active,
                ]);
                responseJson(['ok' => true, 'id' => (int) $pdo->lastInsertId()], 201);
            }

            $target = $pdo->prepare('SELECT id FROM users WHERE id = ? LIMIT 1');
            $target->execute([$id]);
            if (!$target->fetch()) {
                responseJson(['error' => 'Không tìm thấy tài khoản cần sửa.'], 404);
            }

            if ($id === currentUserId() && $active === 0) {
                responseJson(['error' => 'Không thể khóa tài khoản Admin đang đăng nhập.'], 409);
            }

            if ($password !== '') {
                if (strlen($password) < 6) {
                    responseJson(['error' => 'Mật khẩu mới phải có ít nhất 6 ký tự.'], 422);
                }

                $statement = $pdo->prepare(
                    'UPDATE users
                     SET username = ?, full_name = ?, role = ?, employee_id = ?, active = ?, password_hash = ?
                     WHERE id = ?',
                );
                $statement->execute([
                    $username,
                    $fullName,
                    $role,
                    $employeeId,
                    $active,
                    password_hash($password, PASSWORD_DEFAULT),
                    $id,
                ]);
            } else {
                $statement = $pdo->prepare(
                    'UPDATE users
                     SET username = ?, full_name = ?, role = ?, employee_id = ?, active = ?
                     WHERE id = ?',
                );
                $statement->execute([$username, $fullName, $role, $employeeId, $active, $id]);
            }

            responseJson(['ok' => true]);
        }

        if ($method === 'DELETE') {
            $id = intValue($_GET['id'] ?? 0);

            if ($id <= 0) {
                responseJson(['error' => 'Thiếu mã tài khoản cần xóa.'], 422);
            }
            if ($id === currentUserId()) {
                responseJson(['error' => 'Không thể xóa tài khoản Admin đang đăng nhập.'], 409);
            }

            $statement = $pdo->prepare('SELECT id, username FROM users WHERE id = ? LIMIT 1');
            $statement->execute([$id]);
            $target = $statement->fetch();
            if (!$target) {
                responseJson(['error' => 'Không tìm thấy tài khoản cần xóa.'], 404);
            }

            $delete = $pdo->prepare('DELETE FROM users WHERE id = ?');
            $delete->execute([$id]);
            responseJson([
                'ok' => true,
                'message' => 'Đã xóa tài khoản ' . $target['username'] . '.',
            ]);
        }
    }

    responseJson(['error' => 'API không tồn tại.'], 404);
} catch (PDOException $exception) {
    errorResponse('Lỗi cơ sở dữ liệu.', 500, $exception);
} catch (Throwable $exception) {
    errorResponse('Lỗi máy chủ.', 500, $exception);
}
