<?php
declare(strict_types=1);

/**
 * HRFlow - Bộ tính giờ công theo ca trong cùng một ngày.
 *
 * Phạm vi phiên bản tuần 3-4:
 * - Tính phần giao giữa thời gian có mặt và khoảng ca được phân.
 * - Trừ đúng khoảng nghỉ giữa ca (nếu có).
 * - Phân loại đến sớm/đúng giờ/đi muộn và về sớm/đúng giờ/tăng ca.
 * - Không tự cộng thời gian đến sớm vào giờ công thường.
 * - Không tính công khi thiếu một trong hai mốc vào/ra hoặc trạng thái vắng/nghỉ.
 * - Ca qua 00:00 được chủ động từ chối ở phiên bản này, dành cho tuần 5.
 *
 * Tệp này không truy cập cơ sở dữ liệu để có thể kiểm thử độc lập bằng PHP CLI.
 */

/** Chuyển giờ HH:MM hoặc HH:MM:SS thành số giây tính từ đầu ngày. */
function hrflowClockToSeconds(?string $value): ?int
{
    if ($value === null || trim($value) === '') {
        return null;
    }

    $value = trim($value);
    if (!preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/', $value)) {
        return null;
    }

    $parts = array_map('intval', explode(':', $value));
    return ($parts[0] * 3600) + ($parts[1] * 60) + ($parts[2] ?? 0);
}

/** Tính độ dài phần giao của hai khoảng thời gian, đơn vị giây. */
function hrflowOverlapSeconds(int $startA, int $endA, int $startB, int $endB): int
{
    return max(0, min($endA, $endB) - max($startA, $startB));
}

/** Tạo kết quả lỗi có cấu trúc thống nhất, tránh trả số công sai khi cấu hình không hợp lệ. */
function hrflowInvalidAttendanceCalculation(string $code, string $message): array
{
    return [
        'is_valid' => false,
        'error_code' => $code,
        'error_message' => $message,
        'scheduled_minutes' => 0,
        'regular_minutes' => 0,
        'overtime_minutes' => 0,
        'late_minutes' => 0,
        'early_departure_minutes' => 0,
        'arrival_status' => 'not_checked',
        'departure_status' => 'not_checked',
        'actual_presence_minutes' => 0,
    ];
}

/**
 * Tính công cho một bản ghi theo ca tiêu chuẩn trong cùng ngày.
 *
 * $shift yêu cầu:
 *   start_time, end_time, break_start, break_end, break_minutes.
 * Nếu ca không có nghỉ, break_start/break_end để null và break_minutes = 0.
 */
function hrflowCalculateStandardShift(
    ?string $checkIn,
    ?string $checkOut,
    string $attendanceStatus,
    array $shift
): array {
    $shiftStart = hrflowClockToSeconds((string) ($shift['start_time'] ?? ''));
    $shiftEnd = hrflowClockToSeconds((string) ($shift['end_time'] ?? ''));
    $breakStartValue = isset($shift['break_start']) && $shift['break_start'] !== ''
        ? (string) $shift['break_start'] : null;
    $breakEndValue = isset($shift['break_end']) && $shift['break_end'] !== ''
        ? (string) $shift['break_end'] : null;
    $breakStart = hrflowClockToSeconds($breakStartValue);
    $breakEnd = hrflowClockToSeconds($breakEndValue);
    $declaredBreakMinutes = max(0, (int) ($shift['break_minutes'] ?? 0));

    if ($shiftStart === null || $shiftEnd === null) {
        return hrflowInvalidAttendanceCalculation('invalid_shift_time', 'Ca làm thiếu hoặc sai giờ bắt đầu/kết thúc.');
    }

    if ($shiftEnd <= $shiftStart) {
        return hrflowInvalidAttendanceCalculation('overnight_not_supported', 'Phiên bản tuần 3-4 chỉ hỗ trợ ca trong cùng ngày; ca qua đêm sẽ được phát triển ở tuần 5.');
    }

    if (($breakStartValue === null) !== ($breakEndValue === null)) {
        return hrflowInvalidAttendanceCalculation('incomplete_break_window', 'Cần khai báo đồng thời giờ bắt đầu và kết thúc nghỉ giữa ca.');
    }

    $breakDurationSeconds = 0;
    if ($breakStartValue !== null && $breakEndValue !== null) {
        if ($breakStart === null || $breakEnd === null || $breakEnd <= $breakStart) {
            return hrflowInvalidAttendanceCalculation('invalid_break_window', 'Khoảng nghỉ giữa ca không hợp lệ.');
        }
        if ($breakStart < $shiftStart || $breakEnd > $shiftEnd) {
            return hrflowInvalidAttendanceCalculation('break_outside_shift', 'Khoảng nghỉ phải nằm hoàn toàn trong thời gian ca làm.');
        }
        $breakDurationSeconds = $breakEnd - $breakStart;
        if ($declaredBreakMinutes > 0 && (int) floor($breakDurationSeconds / 60) !== $declaredBreakMinutes) {
            return hrflowInvalidAttendanceCalculation('break_duration_mismatch', 'Số phút nghỉ không khớp với khoảng nghỉ đã khai báo.');
        }
    } elseif ($declaredBreakMinutes > 0) {
        return hrflowInvalidAttendanceCalculation('missing_break_window', 'Ca có thời lượng nghỉ nhưng chưa cấu hình giờ bắt đầu/kết thúc nghỉ.');
    }

    $inSeconds = hrflowClockToSeconds($checkIn);
    $outSeconds = hrflowClockToSeconds($checkOut);
    if ($checkIn !== null && $checkIn !== '' && $inSeconds === null) {
        return hrflowInvalidAttendanceCalculation('invalid_check_in', 'Giờ vào không đúng định dạng HH:MM hoặc HH:MM:SS.');
    }
    if ($checkOut !== null && $checkOut !== '' && $outSeconds === null) {
        return hrflowInvalidAttendanceCalculation('invalid_check_out', 'Giờ ra không đúng định dạng HH:MM hoặc HH:MM:SS.');
    }
    if ($inSeconds !== null && $outSeconds !== null && $outSeconds <= $inSeconds) {
        return hrflowInvalidAttendanceCalculation('invalid_time_range', 'Giờ ra phải sau giờ vào trong cùng ngày. Ca qua đêm chưa thuộc phạm vi tuần 4.');
    }

    $arrivalStatus = 'not_checked';
    $lateMinutes = 0;
    if ($inSeconds !== null) {
        if ($inSeconds < $shiftStart) {
            $arrivalStatus = 'early';
        } elseif ($inSeconds > $shiftStart) {
            $arrivalStatus = 'late';
            $lateMinutes = (int) floor(($inSeconds - $shiftStart) / 60);
        } else {
            $arrivalStatus = 'ontime';
        }
    }

    $departureStatus = 'not_checked';
    $earlyDepartureMinutes = 0;
    if ($outSeconds !== null) {
        if ($outSeconds < $shiftEnd) {
            $departureStatus = 'early_departure';
            $earlyDepartureMinutes = (int) floor(($shiftEnd - $outSeconds) / 60);
        } elseif ($outSeconds > $shiftEnd) {
            $departureStatus = 'overtime';
        } else {
            $departureStatus = 'ontime_departure';
        }
    }

    $scheduledSeconds = ($shiftEnd - $shiftStart) - $breakDurationSeconds;
    $regularSeconds = 0;
    $overtimeSeconds = 0;
    $actualPresenceSeconds = 0;

    if (!in_array($attendanceStatus, ['absent', 'leave'], true)
        && $inSeconds !== null && $outSeconds !== null) {
        $actualPresenceSeconds = max(0, $outSeconds - $inSeconds);
        $regularOverlap = hrflowOverlapSeconds($inSeconds, $outSeconds, $shiftStart, $shiftEnd);
        $breakOverlap = 0;
        if ($breakStart !== null && $breakEnd !== null) {
            $breakOverlap = hrflowOverlapSeconds($inSeconds, $outSeconds, $breakStart, $breakEnd);
        }
        $regularSeconds = max(0, $regularOverlap - $breakOverlap);

        // Thời gian trước giờ bắt đầu ca không được tự cộng thành công thường.
        // Chỉ phần hiện diện sau thời điểm kết thúc ca mới được tách thành tăng ca.
        $overtimeStart = max($inSeconds, $shiftEnd);
        $overtimeSeconds = max(0, $outSeconds - $overtimeStart);
    }

    return [
        'is_valid' => true,
        'error_code' => null,
        'error_message' => null,
        'scheduled_minutes' => (int) floor($scheduledSeconds / 60),
        'regular_minutes' => (int) floor($regularSeconds / 60),
        'overtime_minutes' => (int) floor($overtimeSeconds / 60),
        'late_minutes' => $lateMinutes,
        'early_departure_minutes' => $earlyDepartureMinutes,
        'arrival_status' => $arrivalStatus,
        'departure_status' => $departureStatus,
        'actual_presence_minutes' => (int) floor($actualPresenceSeconds / 60),
    ];
}
