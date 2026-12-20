<?php
declare(strict_types=1);

namespace CertiHR\Tests;

use CertiHR\Api;
use CertiHR\AuthService;
use CertiHR\Database;
use CertiHR\EmployeeRepository;
use PHPUnit\Framework\TestCase;

/**
 * Route tests: the whole API with a fresh in-memory database and the fake ML client.
 * Covers registration/login, employee records, prediction + saving, budget plan, batch, analytics.
 */
final class ApiTest extends TestCase
{
    private Api $api;
    private FakeMlClient $ml;
    private string $token;

    protected function setUp(): void
    {
        $db = new Database(':memory:');                                  // brand-new empty database per test
        $db->seedEmployees(__DIR__ . '/../seed/employees.csv');          // the 294 held-out employees
        $this->ml = new FakeMlClient();
        $this->api = new Api($db, new AuthService($db->pdo), new EmployeeRepository($db->pdo), $this->ml, ['app_version' => 'test']);
        [$status, $body] = $this->call('POST', '/api/auth/register', ['name' => 'Test HR', 'email' => 'hr@example.test', 'password' => 'secret-pass-1']);
        $this->assertSame(201, $status);
        $this->token = $body['token'];
    }

    /** @return array{0: int, 1: array<string, mixed>} */
    private function call(string $method, string $path, mixed $body = null, ?string $token = null, array $query = []): array
    {
        return $this->api->handle($method, $path, $body, $token, $query);
    }

    /** @return array{0: int, 1: array<string, mixed>} same as call() but logged in */
    private function auth(string $method, string $path, mixed $body = null, array $query = []): array
    {
        return $this->call($method, $path, $body, $this->token, $query);
    }

    public function testHealthIsPublic(): void
    {
        [$status, $body] = $this->call('GET', '/api/health');
        $this->assertSame(200, $status);
        $this->assertSame('ok', $body['ml_service']['status']);
    }

    public function testProtectedRoutesNeedLogin(): void
    {
        $this->assertSame(401, $this->call('GET', '/api/employees')[0]);
        $this->assertSame(401, $this->call('GET', '/api/employees', null, 'wrong-token')[0]);
    }

    public function testLoginAndLogout(): void
    {
        $this->assertSame(401, $this->call('POST', '/api/auth/login', ['email' => 'hr@example.test', 'password' => 'nope'])[0]);
        [$status, $body] = $this->call('POST', '/api/auth/login', ['email' => 'HR@example.test', 'password' => 'secret-pass-1']);
        $this->assertSame(200, $status);
        $this->assertSame('Test HR', $this->call('GET', '/api/auth/me', null, $body['token'])[1]['user']['name']);
        $this->call('POST', '/api/auth/logout', null, $body['token']);
        $this->assertSame(401, $this->call('GET', '/api/auth/me', null, $body['token'])[0]);
    }

    public function testRegistrationValidation(): void
    {
        $this->assertSame(409, $this->call('POST', '/api/auth/register', ['name' => 'Again', 'email' => 'hr@example.test', 'password' => 'secret-pass-1'])[0]);
        [$status, $body] = $this->call('POST', '/api/auth/register', ['name' => 'X', 'email' => 'bad', 'password' => 'short']);
        $this->assertSame(422, $status);
        $this->assertCount(3, $body['details']);
    }

    public function testEmployeeListWithSummaryAndFilters(): void
    {
        [$status, $body] = $this->auth('GET', '/api/employees');
        $this->assertSame(200, $status);
        $this->assertSame(294, $body['summary']['total']);
        $this->assertSame(294, $body['summary']['high'] + $body['summary']['medium'] + $body['summary']['low']);
        $this->assertGreaterThanOrEqual($body['employees'][1]['probability'], $body['employees'][0]['probability']);  // riskiest first
        $this->assertSame(1, $this->ml->calls);                              // all 294 scored in ONE call
        [, $sales] = $this->auth('GET', '/api/employees', null, ['department' => 'Sales', 'risk' => 'High']);
        foreach ($sales['employees'] as $e) {
            $this->assertSame('Sales', $e['department']);
            $this->assertSame('High', $e['risk_level']);
        }
    }

    public function testEmployeeProfile(): void
    {
        [$status, $body] = $this->auth('GET', '/api/employees/E1000');
        $this->assertSame(200, $status);
        $this->assertArrayHasKey('drivers', $body['prediction']);
        $this->assertContains($body['budget']['advice'], ['keep', 'reserve']);
        $this->assertSame(404, $this->auth('GET', '/api/employees/E9999')[0]);
    }

    public function testCreateAndDeleteEmployee(): void
    {
        [$status, $body] = $this->auth('POST', '/api/employees', ['name' => 'New Hire', 'record' => Fixtures::record()]);
        $this->assertSame(201, $status);
        $this->assertSame('E2000', $body['id']);
        $this->assertSame(422, $this->auth('POST', '/api/employees', ['record' => ['Age' => 'old']])[0]);
        $this->assertSame(200, $this->auth('DELETE', '/api/employees/E2000')[0]);
        $this->assertSame(404, $this->auth('DELETE', '/api/employees/E2000')[0]);
    }

    public function testPredictAndSaveResult(): void
    {
        $this->assertSame(422, $this->auth('POST', '/api/predict', ['OverTime' => 'Maybe'])[0]);
        [$status, $body] = $this->auth('POST', '/api/predict', ['record' => Fixtures::record(), 'save' => true, 'label' => 'Exit-risk review']);
        $this->assertSame(200, $status);
        $this->assertEqualsWithDelta(Fixtures::data()['employees'][0]['probability'], $body['probability'], 1e-9);  // real sklearn value
        $this->assertArrayHasKey('saved_id', $body);
        [, $history] = $this->auth('GET', '/api/predictions');
        $this->assertSame('Exit-risk review', $history['predictions'][0]['label']);
    }

    public function testBudgetPlanUsesDatabaseEmployees(): void
    {
        [$status, $plan] = $this->auth('POST', '/api/plan', ['budget' => 1700000]);
        $this->assertSame(200, $status);
        $this->assertEqualsWithDelta(Fixtures::data()['plan']['total'], $plan['total_budget'], 1.0);  // same as Python
        $this->assertArrayHasKey('budget_check', $plan);
        $this->assertSame(422, $this->auth('POST', '/api/plan', ['settings' => ['confidence' => 0.5]])[0]);
    }

    public function testBatchWithDriftReport(): void
    {
        $rows = [Fixtures::record(0), Fixtures::record(1), ['Age' => 'x']];
        [$status, $body] = $this->auth('POST', '/api/batch', ['employees' => $rows]);
        $this->assertSame(200, $status);
        $this->assertSame(['rows' => 3, 'valid' => 2, 'invalid' => 1], array_slice($body['summary'], 0, 3));
        $this->assertArrayHasKey('status', $body['drift']);
    }

    public function testDepartmentAnalyticsAddUp(): void
    {
        [, $body] = $this->auth('GET', '/api/analytics/departments');
        $this->assertSame(294, array_sum(array_column($body['departments'], 'headcount')));
    }

    public function testMlServiceDownGives502(): void
    {
        $this->ml->down = true;
        $this->assertSame(502, $this->auth('GET', '/api/employees')[0]);
        $this->assertSame(503, $this->call('GET', '/api/health')[0]);
    }

    public function testSystemInfo(): void
    {
        [$status, $body] = $this->auth('GET', '/api/system');
        $this->assertSame(200, $status);
        $this->assertSame(294, $body['counts']['employees']);
        $this->assertCount(3, $body['services']);
    }
}
