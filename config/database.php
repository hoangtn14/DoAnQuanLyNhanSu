<?php
declare(strict_types=1);

/**
 * HRFlow - Kết nối MySQL cho môi trường XAMPP/local.
 */

const HRFLOW_DB_HOST = '127.0.0.1';
const HRFLOW_DB_NAME = 'hrflow';
const HRFLOW_DB_USER = 'root';
const HRFLOW_DB_PASSWORD = '';
const HRFLOW_DB_CHARSET = 'utf8mb4';
const HRFLOW_DEBUG = true; // Đổi thành false khi triển khai production.

$dsn = sprintf(
    'mysql:host=%s;dbname=%s;charset=%s',
    HRFLOW_DB_HOST,
    HRFLOW_DB_NAME,
    HRFLOW_DB_CHARSET,
);

$options = [
    PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES   => false,
    PDO::ATTR_STRINGIFY_FETCHES  => false,
];

// Không hiển thị warning/fatal trực tiếp lên response JSON.
ini_set('display_errors', '0');

try {
    $pdo = new PDO($dsn, HRFLOW_DB_USER, HRFLOW_DB_PASSWORD, $options);
} catch (PDOException $exception) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');

    $payload = ['error' => 'Không kết nối được cơ sở dữ liệu.'];

    if (HRFLOW_DEBUG) {
        $payload['detail'] = $exception->getMessage();
    }

    error_log('[HRFlow DB] ' . $exception->getMessage());
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
