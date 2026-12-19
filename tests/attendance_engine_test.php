<?php
declare(strict_types=1);

require_once __DIR__ . '/../api/attendance_engine.php';

$tests = [];
$standardShift = [
    'start_time' => '08:00:00',
    'end_time' => '17:00:00',
    'break_start' => '12:00:00',
    'break_end' => '13:00:00',
    'break_minutes' => 60,
];

$tests[] = ['Ca chuẩn đủ giờ', '08:00', '17:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>480,'overtime_minutes'=>0,'arrival_status'=>'ontime','departure_status'=>'ontime_departure']];
$tests[] = ['Đến sớm không cộng thêm công', '07:45', '17:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>480,'overtime_minutes'=>0,'arrival_status'=>'early']];
$tests[] = ['Đi muộn 30 phút', '08:30', '17:00', 'late', $standardShift, ['is_valid'=>true,'regular_minutes'=>450,'late_minutes'=>30,'arrival_status'=>'late']];
$tests[] = ['Về sớm 30 phút', '08:00', '16:30', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>450,'early_departure_minutes'=>30,'departure_status'=>'early_departure']];
$tests[] = ['Tăng ca 60 phút', '08:00', '18:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>480,'overtime_minutes'=>60,'departure_status'=>'overtime']];
$tests[] = ['Đi muộn và tăng ca', '08:30', '18:00', 'late', $standardShift, ['is_valid'=>true,'regular_minutes'=>450,'overtime_minutes'=>60,'late_minutes'=>30]];
$tests[] = ['Đến rất sớm và tăng ca', '07:00', '18:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>480,'overtime_minutes'=>60,'arrival_status'=>'early']];
$tests[] = ['Hiện diện cắt qua giờ nghỉ', '11:30', '13:30', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>60,'overtime_minutes'=>0]];
$tests[] = ['Chỉ hiện diện trong giờ nghỉ', '12:00', '13:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>0,'overtime_minutes'=>0]];
$tests[] = ['Trước giờ nghỉ 30 phút', '11:30', '12:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>30]];
$tests[] = ['Sau giờ nghỉ 60 phút', '13:00', '14:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>60]];
$tests[] = ['Trạng thái vắng không có công', '08:00', '17:00', 'absent', $standardShift, ['is_valid'=>true,'regular_minutes'=>0,'overtime_minutes'=>0]];
$tests[] = ['Trạng thái nghỉ không có công', '08:00', '18:00', 'leave', $standardShift, ['is_valid'=>true,'regular_minutes'=>0,'overtime_minutes'=>0]];
$tests[] = ['Có giờ vào nhưng thiếu giờ ra', '08:10', null, 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>0,'overtime_minutes'=>0,'arrival_status'=>'late','departure_status'=>'not_checked']];
$tests[] = ['Có giờ ra nhưng thiếu giờ vào', null, '17:10', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>0,'overtime_minutes'=>0,'arrival_status'=>'not_checked']];
$tests[] = ['Chỉ có mặt trước khi ca bắt đầu', '07:00', '08:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>0,'overtime_minutes'=>0]];
$tests[] = ['Làm hai giờ đầu ca', '07:30', '10:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>120,'overtime_minutes'=>0]];
$tests[] = ['Làm một giờ cuối ca', '16:00', '17:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>60]];
$tests[] = ['Làm một giờ cuối ca và 30 phút OT', '16:00', '17:30', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>60,'overtime_minutes'=>30]];
$tests[] = ['Chỉ đến sau khi ca kết thúc', '18:00', '19:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>0,'overtime_minutes'=>60,'arrival_status'=>'late']];
$tests[] = ['Giờ ra bằng giờ vào', '08:00', '08:00', 'present', $standardShift, ['is_valid'=>false,'error_code'=>'invalid_time_range']];
$tests[] = ['Giờ có giây được xử lý theo phút', '08:00:30', '17:00:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>479]];
$tests[] = ['Khoảng nghỉ nằm trong giờ có mặt', '11:00', '14:00', 'present', $standardShift, ['is_valid'=>true,'regular_minutes'=>120]];
$tests[] = ['Nghỉ vượt ra ngoài ca', '08:00', '17:00', 'present', array_merge($standardShift, ['break_start'=>'07:00','break_end'=>'08:30']), ['is_valid'=>false,'error_code'=>'break_outside_shift']];
$tests[] = ['Thiếu mốc kết thúc nghỉ', '08:00', '17:00', 'present', array_merge($standardShift, ['break_end'=>null]), ['is_valid'=>false,'error_code'=>'incomplete_break_window']];
$tests[] = ['Thời lượng nghỉ không khớp', '08:00', '17:00', 'present', array_merge($standardShift, ['break_minutes'=>45]), ['is_valid'=>false,'error_code'=>'break_duration_mismatch']];
$tests[] = ['Ca qua nửa đêm chưa hỗ trợ', '22:00', '06:00', 'present', array_merge($standardShift, ['start_time'=>'22:00','end_time'=>'06:00']), ['is_valid'=>false,'error_code'=>'overnight_not_supported']];
$tests[] = ['Giờ vào sai định dạng', '25:00', '17:00', 'present', $standardShift, ['is_valid'=>false,'error_code'=>'invalid_check_in']];
$tests[] = ['Ca không có nghỉ', '09:00', '12:00', 'present', ['start_time'=>'09:00','end_time'=>'12:00','break_start'=>null,'break_end'=>null,'break_minutes'=>0], ['is_valid'=>true,'regular_minutes'=>180,'scheduled_minutes'=>180]];
$tests[] = ['Ca khác giờ hành chính, có nghỉ riêng', '09:30', '18:00', 'late', ['start_time'=>'09:00','end_time'=>'18:00','break_start'=>'13:00','break_end'=>'14:00','break_minutes'=>60], ['is_valid'=>true,'regular_minutes'=>450,'late_minutes'=>30,'departure_status'=>'ontime_departure']];
$tests[] = ['Ca khác giờ, kết thúc sớm 30 phút', '09:00', '17:30', 'present', ['start_time'=>'09:00','end_time'=>'18:00','break_start'=>'13:00','break_end'=>'14:00','break_minutes'=>60], ['is_valid'=>true,'regular_minutes'=>450,'early_departure_minutes'=>30]];
$tests[] = ['Ca có nghỉ 30 phút', '08:00', '12:00', 'present', ['start_time'=>'08:00','end_time'=>'12:00','break_start'=>'10:00','break_end'=>'10:30','break_minutes'=>30], ['is_valid'=>true,'regular_minutes'=>210,'scheduled_minutes'=>210]];
$tests[] = ['Cấu hình có phút nghỉ nhưng chưa có khung nghỉ', '08:00', '17:00', 'present', ['start_time'=>'08:00','end_time'=>'17:00','break_start'=>null,'break_end'=>null,'break_minutes'=>60], ['is_valid'=>false,'error_code'=>'missing_break_window']];

$passed = 0;
$failed = [];
foreach ($tests as [$name, $checkIn, $checkOut, $status, $shift, $expected]) {
    $actual = hrflowCalculateStandardShift($checkIn, $checkOut, $status, $shift);
    $errors = [];
    foreach ($expected as $key => $expectedValue) {
        if (($actual[$key] ?? null) !== $expectedValue) {
            $errors[] = "$key expected=" . var_export($expectedValue, true) . ' actual=' . var_export($actual[$key] ?? null, true);
        }
    }
    if ($errors) {
        $failed[] = ['test' => $name, 'errors' => $errors, 'actual' => $actual];
    } else {
        $passed++;
    }
}

printf("HRFlow attendance engine tests: %d/%d passed\n", $passed, count($tests));
foreach ($failed as $failure) {
    echo "FAIL: {$failure['test']}\n";
    foreach ($failure['errors'] as $error) echo "  - $error\n";
}
exit($failed ? 1 : 0);
