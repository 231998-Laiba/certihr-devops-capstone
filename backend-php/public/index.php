<?php
declare(strict_types=1);

/**
 * Front controller: Apache sends EVERY /api/... request to this file.
 * It reads the request, applies CORS, builds the services from environment variables,
 * asks CertiHR\Api for the answer and sends it back as JSON.
 */

require __DIR__ . '/../vendor/autoload.php';                       // Composer autoloader (loads src/ classes)

use CertiHR\Api;
use CertiHR\AuthService;
use CertiHR\Database;
use CertiHR\EmployeeRepository;
use CertiHR\MlClient;

/** Reads an environment variable with a default (all configuration comes from .env / compose.yaml). */
function env(string $name, string $default): string
{
    $value = getenv($name);
    return $value === false || $value === '' ? $default : $value;
}

/**
 * Sends a JSON answer and stops.
 * @param array<string, mixed> $body
 */
function send(int $status, array $body): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');                               // API answers must never be cached
    header('X-Content-Type-Options: nosniff');                       // basic security header
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
    exit;
}

// ---------------- CORS: which websites may call this API from a browser ----------------
$allowed = array_map('trim', explode(',', env('CORS_ALLOWED_ORIGINS', 'http://localhost:4200')));
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '' && (in_array($origin, $allowed, true) || in_array('*', $allowed, true))) {
    header('Access-Control-Allow-Origin: ' . $origin);              // echo the allowed origin back
    header('Vary: Origin');                                          // caches must keep answers per origin
    header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Access-Control-Max-Age: 600');                           // browser may remember this for 10 minutes
}
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {                                         // CORS "preflight" request: no body needed
    http_response_code(204);
    exit;
}

// ---------------- Read the request ----------------
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$raw = file_get_contents('php://input');
$body = null;
if ($raw !== '' && $raw !== false) {
    try {
        $body = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        send(400, ['error' => 'Body is not valid JSON']);
    }
}
$authHeader = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
if ($authHeader === '' && function_exists('getallheaders')) {      // some Apache setups hide this header
    $authHeader = array_change_key_case(getallheaders())['authorization'] ?? '';
}
$token = preg_match('/^Bearer\s+(\S+)$/', $authHeader, $m) ? $m[1] : null;  // "Bearer abc123" -> "abc123"

// ---------------- Build the services and answer ----------------
try {
    $db = new Database(env('DB_PATH', __DIR__ . '/../data/certihr.sqlite'));
    $db->seedEmployees(env('SEED_FILE', __DIR__ . '/../seed/employees.csv'));   // only the first time
    $api = new Api(
        $db,
        new AuthService($db->pdo, (int) env('SESSION_HOURS', '8')),
        new EmployeeRepository($db->pdo),
        new MlClient(env('ML_SERVICE_URL', 'http://ml-service:5000'), (int) env('ML_TIMEOUT_SECONDS', '20')),
        ['app_version' => env('APP_VERSION', 'dev'), 'environment' => env('APP_ENV', 'development'),
         'image_tag' => env('IMAGE_TAG', 'local'), 'git_commit' => env('GIT_COMMIT', 'unknown'),
         'server' => env('SERVER_NAME_LABEL', gethostname() ?: 'unknown')],
    );
    [$status, $answer] = $api->handle($method, $path, $body, $token, $_GET);
    send($status, $answer);
} catch (Throwable $e) {
    error_log('CertiHR API error: ' . $e->getMessage());             // details go to the container log only
    send(500, ['error' => 'Internal server error']);
}
