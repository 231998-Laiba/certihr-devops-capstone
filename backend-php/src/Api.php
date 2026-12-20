<?php
declare(strict_types=1);

namespace CertiHR;

/**
 * CertiHR REST API: one method per route. It returns [HTTP status, JSON body], so PHPUnit can
 * test every route directly without a web server (public/index.php does the real HTTP part).
 *
 * Public routes
 *   GET  /health                      PHP, database and ML-service status
 *   POST /auth/register               create an HR account
 *   POST /auth/login                  get a login token
 * Routes that need "Authorization: Bearer <token>"
 *   GET  /auth/me, POST /auth/logout
 *   GET  /schema                      input fields, allowed values, typical values, budget defaults
 *   GET  /employees                   list + search/filter (?q=&department=&risk=&overtime=) with real model risk
 *   POST /employees                   add an employee record
 *   GET  /employees/{id}              profile: record, risk, drivers, keep-or-replace costs
 *   DELETE /employees/{id}            remove an employee record
 *   POST /predict                     risk for submitted features (optionally saved: {"save": true})
 *   GET  /predictions                 saved risk assessments of the logged-in user
 *   POST /plan                        NOVELTY: Keep-or-Replace budget plan
 *   POST /batch                       many employees -> predictions + data-drift report
 *   GET  /analytics/departments       department-level workforce and risk numbers
 *   GET  /report, GET /registry       model performance report and model registry (from the ML service)
 *   GET  /system                      deployment information for the DevOps page
 */
final class Api
{
    /** @var ?array<string, mixed> model metadata, loaded from the ML service once per request */
    private ?array $meta = null;
    /** @var ?array<string, mixed> logged-in user */
    private ?array $user = null;

    /** @param array<string, string> $info deployment information (version, environment, image tag, commit) */
    public function __construct(
        private Database $db,
        private AuthService $auth,
        private EmployeeRepository $employees,
        private MlClient $ml,
        private array $info = [],
    ) {
    }

    /**
     * Entry point: picks the route.
     * @param array<string, string> $query URL query parameters
     * @return array{0: int, 1: array<string, mixed>}
     */
    public function handle(string $method, string $path, mixed $body, ?string $token, array $query = []): array
    {
        $path = '/' . trim((string) preg_replace('#^/api#', '', $path), '/');      // "/api/employees/" -> "/employees"
        try {
            // ---- public routes ----
            if ($method === 'GET' && ($path === '/' || $path === '/health')) {
                return $this->health();
            }
            if ($method === 'POST' && $path === '/auth/register') {
                return $this->register($body);
            }
            if ($method === 'POST' && $path === '/auth/login') {
                $session = $this->auth->login($body);
                return $session ? [200, $session] : [401, ['error' => 'Wrong email or password']];
            }

            // ---- everything else needs a valid login token ----
            $this->user = $this->auth->userFromToken($token);
            if ($this->user === null) {
                return [401, ['error' => 'Please log in first']];
            }
            if (preg_match('#^/employees/([A-Za-z0-9_-]{1,20})$#', $path, $m)) {
                return match ($method) {
                    'GET' => $this->employee($m[1]),
                    'DELETE' => $this->employees->delete($m[1]) ? [200, ['deleted' => $m[1]]] : [404, ['error' => 'Employee not found']],
                    default => [405, ['error' => 'Method not allowed']],
                };
            }
            return match ("$method $path") {
                'GET /auth/me' => [200, ['user' => $this->user]],
                'POST /auth/logout' => $this->logout($token),
                'GET /schema' => $this->schema(),
                'GET /employees' => $this->employeeList($query),
                'POST /employees' => $this->createEmployee($body),
                'POST /predict' => $this->predict($body),
                'GET /predictions' => [200, ['predictions' => $this->employees->predictions($this->user['id'])]],
                'POST /plan' => $this->plan($body),
                'POST /batch' => $this->batch($body),
                'GET /analytics/departments' => $this->departments(),
                'GET /report' => [200, $this->ml->report()],
                'GET /registry' => [200, $this->ml->registry()],
                'GET /system' => $this->system(),
                default => [404, ['error' => "No route for $method /api$path"]],
            };
        } catch (MlServiceException $e) {
            return [502, ['error' => $e->getMessage()]];                   // the ML service is down or failed
        }
    }

    // ------------------------------------------------------------------ helpers

    /** @return array<string, mixed> */
    private function meta(): array
    {
        return $this->meta ??= $this->ml->metadata();
    }

    private function validator(): Validator
    {
        return new Validator($this->meta());
    }

    /**
     * Scores all given employees with ONE call to the ML service and adds HR fields.
     * @param list<array{id: string, name: ?string, record: array<string, mixed>}> $rows
     * @return list<array<string, mixed>>
     */
    private function score(array $rows): array
    {
        if (!$rows) {
            return [];
        }
        $results = $this->ml->predict(array_map(fn($r) => $r['record'], $rows));
        $out = [];
        foreach ($rows as $i => $r) {
            $rec = $r['record'];
            $out[] = ['id' => $r['id'], 'name' => $r['name'] ?? null, 'department' => $rec['Department'],
                      'role' => $rec['JobRole'], 'overtime' => $rec['OverTime'], 'income' => (int) $rec['MonthlyIncome'],
                      'job_level' => (int) $rec['JobLevel'], 'age' => (int) $rec['Age'], 'years_at_company' => (int) $rec['YearsAtCompany']]
                    + $results[$i] + Planner::keepOrReplace($rec, (float) $results[$i]['probability']);
        }
        return $out;
    }

    // ------------------------------------------------------------------ routes

    /** @return array{0: int, 1: array<string, mixed>} */
    private function health(): array
    {
        try {
            $ml = $this->ml->health();
        } catch (MlServiceException $e) {
            $ml = ['status' => 'down', 'error' => $e->getMessage()];
        }
        $dbOk = (bool) $this->db->pdo->query('SELECT 1')->fetchColumn();
        $ok = $dbOk && ($ml['status'] ?? '') === 'ok';
        return [$ok ? 200 : 503, ['status' => $ok ? 'ok' : 'degraded', 'service' => 'CertiHR PHP API', 'php' => PHP_VERSION,
                                  'database' => $dbOk ? 'ok' : 'down', 'ml_service' => $ml,
                                  'version' => $this->info['app_version'] ?? 'dev']];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function register(mixed $body): array
    {
        [$user, $problems] = $this->auth->register($body);
        if ($problems) {
            return [in_array('an account with this email already exists', $problems, true) ? 409 : 422,
                    ['error' => 'Registration failed', 'details' => $problems]];
        }
        $session = $this->auth->login($body);                                 // log the new user in straight away
        return [201, ['user' => $user, 'token' => $session['token'] ?? null]];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function logout(?string $token): array
    {
        $this->auth->logout((string) $token);
        return [200, ['logged_out' => true]];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function schema(): array
    {
        $m = $this->meta();
        return [200, ['inputs' => $m['raw_inputs'], 'schema' => $m['schema'], 'defaults' => $m['defaults'],
                      'bands' => $m['bands'], 'budget_defaults' => Planner::DEFAULTS,
                      'model_version' => $m['version'], 'champion' => $m['champion']]];
    }

    /**
     * @param array<string, string> $query
     * @return array{0: int, 1: array<string, mixed>}
     */
    private function employeeList(array $query): array
    {
        $all = $this->score($this->employees->all());
        $q = strtolower(trim($query['q'] ?? ''));
        $items = array_values(array_filter($all, fn($e) =>
            ($q === '' || str_contains(strtolower($e['id'] . ' ' . ($e['name'] ?? '') . ' ' . $e['role'] . ' ' . $e['department']), $q))
            && (($query['department'] ?? '') === '' || $e['department'] === $query['department'])
            && (($query['risk'] ?? '') === '' || $e['risk_level'] === $query['risk'])
            && (($query['overtime'] ?? '') === '' || $e['overtime'] === $query['overtime'])));
        usort($items, fn($a, $b) => $b['probability'] <=> $a['probability']);   // highest risk first
        $summary = ['total' => count($all), 'shown' => count($items),
                    'high' => count(array_filter($all, fn($e) => $e['risk_level'] === 'High')),
                    'medium' => count(array_filter($all, fn($e) => $e['risk_level'] === 'Medium')),
                    'low' => count(array_filter($all, fn($e) => $e['risk_level'] === 'Low')),
                    'expected_leavers' => round(array_sum(array_column($all, 'probability')), 1),
                    'expected_replacement_cost' => round(array_sum(array_column($all, 'expected_loss'))),
                    'departments' => array_values(array_unique(array_column($all, 'department')))];
        return [200, ['summary' => $summary, 'employees' => $items, 'model_version' => $this->meta()['version']]];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function employee(string $id): array
    {
        $row = $this->employees->find($id);
        if ($row === null) {
            return [404, ['error' => 'Employee not found']];
        }
        $pred = $this->ml->predict([$row['record']], true)[0];                 // with explanation (drivers)
        return [200, ['employee' => $row, 'prediction' => $pred,
                      'budget' => Planner::keepOrReplace($row['record'], (float) $pred['probability']),
                      'model_version' => $this->meta()['version']]];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function createEmployee(mixed $body): array
    {
        $record = is_array($body) && isset($body['record']) ? $body['record'] : $body;
        $name = is_array($body) && isset($body['name']) ? trim((string) $body['name']) : null;
        [$clean, $problems] = $this->validator()->check($record);
        if ($name !== null && mb_strlen($name) > 80) {
            $problems[] = 'name must be at most 80 characters';
        }
        if ($problems) {
            return [422, ['error' => 'Invalid employee record', 'details' => $problems]];
        }
        $id = $this->employees->create($clean, $name ?: null);
        return [201, ['id' => $id] + $this->employee($id)[1]];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function predict(mixed $body): array
    {
        $record = is_array($body) && isset($body['record']) ? $body['record'] : $body;   // {"record": {...}} or the record itself
        if (is_array($record)) {
            unset($record['save'], $record['label']);
        }
        [$clean, $problems] = $this->validator()->check($record);
        if ($problems) {
            return [422, ['error' => 'Invalid employee record', 'details' => $problems]];
        }
        $pred = $this->ml->predict([$clean], true)[0];
        $budget = Planner::keepOrReplace($clean, (float) $pred['probability']);
        $out = $pred + ['budget' => $budget, 'model_version' => $this->meta()['version'], 'champion' => $this->meta()['champion']];
        if (is_array($body) && !empty($body['save'])) {                       // "result submission": keep it in history
            $label = isset($body['label']) ? mb_substr(trim((string) $body['label']), 0, 80) : null;
            $employeeId = isset($body['employee_id']) ? (string) $body['employee_id'] : null;
            $out['saved_id'] = $this->employees->savePrediction($this->user['id'], $employeeId, $label ?: null, $clean,
                (float) $pred['probability'], (string) $pred['risk_level'], $budget['advice'], (string) $this->meta()['version']);
        }
        return [200, $out];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function plan(mixed $body): array
    {
        $data = $body ?? [];
        if (!is_array($data) || ($data !== [] && array_is_list($data))) {
            return [400, ['error' => 'Send a JSON object: {"settings": {...}, "budget": 1500000, "employees": [...] (optional)}']];
        }
        [$settings, $problems] = Planner::settings(isset($data['settings']) && is_array($data['settings']) ? $data['settings'] : null);
        $budget = null;
        if (isset($data['budget']) && $data['budget'] !== '') {      // isset() already excludes null
            if (!is_numeric($data['budget']) || $data['budget'] < 0) {
                $problems[] = 'budget must be a positive number';
            } else {
                $budget = (float) $data['budget'];
            }
        }
        if ($problems) {
            return [422, ['error' => 'Invalid plan settings', 'details' => $problems]];
        }
        if (isset($data['employees'])) {                                     // a team uploaded from CSV
            if (!is_array($data['employees']) || !array_is_list($data['employees']) || count($data['employees']) < 1 || count($data['employees']) > 2000) {
                return [400, ['error' => 'employees must be a list of 1 to 2000 records']];
            }
            $rows = [];
            foreach ($data['employees'] as $i => $rec) {
                [$clean, $bad] = $this->validator()->check($rec);
                if (!$bad) {
                    $rows[] = ['id' => (string) ($rec['EmployeeId'] ?? $rec['EmployeeNumber'] ?? 'row ' . ($i + 1)), 'name' => null, 'record' => $clean];
                }
            }
            if (!$rows) {
                return [422, ['error' => 'No valid employee records']];
            }
        } else {
            $rows = $this->employees->all();                                  // everyone in the database
        }
        $probs = $this->ml->predict(array_map(fn($r) => $r['record'], $rows));
        $team = [];
        foreach ($rows as $i => $r) {
            $team[] = ['id' => $r['id'], 'record' => $r['record'], 'probability' => (float) $probs[$i]['probability']];
        }
        return [200, Planner::plan($team, $settings, $budget)];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function batch(mixed $body): array
    {
        $list = is_array($body) ? ($body['employees'] ?? null) : null;
        if (!is_array($list) || !array_is_list($list) || count($list) < 1 || count($list) > 2000) {
            return [400, ['error' => 'Send {"employees": [...]} with 1 to 2000 records']];
        }
        $rows = $errors = [];
        foreach ($list as $i => $rec) {
            [$clean, $problems] = $this->validator()->check($rec);
            $id = (string) (is_array($rec) ? ($rec['EmployeeId'] ?? $rec['EmployeeNumber'] ?? 'row ' . ($i + 1)) : 'row ' . ($i + 1));
            if ($problems) {
                $errors[] = ['id' => $id, 'error' => $problems];
            } else {
                $rows[] = ['id' => $id, 'name' => null, 'record' => $clean];
            }
        }
        $scored = $this->score($rows);
        $summary = ['rows' => count($list), 'valid' => count($scored), 'invalid' => count($errors),
                    'high' => count(array_filter($scored, fn($r) => $r['risk_level'] === 'High')),
                    'medium' => count(array_filter($scored, fn($r) => $r['risk_level'] === 'Medium'))];
        return [200, ['summary' => $summary, 'results' => array_merge($scored, $errors),
                      'drift' => $rows ? Drift::report($this->meta()['drift_reference'], array_column($rows, 'record')) : null]];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function departments(): array
    {
        $groups = [];
        foreach ($this->score($this->employees->all()) as $e) {
            $groups[$e['department']][] = $e;
        }
        $out = [];
        foreach ($groups as $dept => $list) {
            $n = count($list);
            $out[] = ['department' => $dept, 'headcount' => $n,
                      'high' => count(array_filter($list, fn($e) => $e['risk_level'] === 'High')),
                      'medium' => count(array_filter($list, fn($e) => $e['risk_level'] === 'Medium')),
                      'low' => count(array_filter($list, fn($e) => $e['risk_level'] === 'Low')),
                      'average_risk' => round(array_sum(array_column($list, 'probability')) / $n, 4),
                      'expected_leavers' => round(array_sum(array_column($list, 'probability')), 1),
                      'expected_replacement_cost' => round(array_sum(array_column($list, 'expected_loss'))),
                      'average_monthly_income' => round(array_sum(array_column($list, 'income')) / $n),
                      'overtime_share' => round(count(array_filter($list, fn($e) => $e['overtime'] === 'Yes')) / $n, 4),
                      'keep_advice' => count(array_filter($list, fn($e) => $e['advice'] === 'keep'))];
        }
        usort($out, fn($a, $b) => $b['headcount'] <=> $a['headcount']);
        return [200, ['departments' => $out]];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function system(): array
    {
        [, $health] = $this->health();
        return [200, ['application' => 'CertiHR', 'version' => $this->info['app_version'] ?? 'dev',
                      'environment' => $this->info['environment'] ?? 'development',
                      'image_tag' => $this->info['image_tag'] ?? 'local', 'git_commit' => $this->info['git_commit'] ?? 'unknown',
                      'server_time' => gmdate('c'), 'php' => PHP_VERSION, 'server' => $this->info['server'] ?? 'unknown',
                      'health' => $health,
                      'counts' => ['employees' => $this->employees->count('employees'), 'users' => $this->employees->count('users'),
                                   'saved_assessments' => $this->employees->count('predictions')],
                      'services' => [
                          ['name' => 'frontend', 'technology' => 'Angular 21 on Nginx', 'role' => 'User interface'],
                          ['name' => 'backend-php', 'technology' => 'PHP ' . PHP_VERSION . ' on Apache', 'role' => 'REST API, login, records, budget planner'],
                          ['name' => 'ml-service', 'technology' => 'Python, Flask, scikit-learn', 'role' => 'Attrition model inference'],
                      ]]];
    }
}
