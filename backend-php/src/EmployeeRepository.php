<?php
declare(strict_types=1);

namespace CertiHR;

use PDO;

/** Reads and writes employee records and saved risk assessments in the database. */
final class EmployeeRepository
{
    public function __construct(private PDO $pdo)
    {
    }

    /** @return list<array{id: string, name: ?string, record: array<string, mixed>, source: string}> */
    public function all(): array
    {
        $rows = $this->pdo->query('SELECT id, name, record, source FROM employees ORDER BY id')->fetchAll();
        return array_map(fn(array $r) => ['record' => json_decode($r['record'], true)] + $r, $rows);
    }

    /** @return ?array{id: string, name: ?string, record: array<string, mixed>, source: string} */
    public function find(string $id): ?array
    {
        $q = $this->pdo->prepare('SELECT id, name, record, source FROM employees WHERE id = ?');
        $q->execute([$id]);
        $r = $q->fetch();
        return $r ? ['record' => json_decode($r['record'], true)] + $r : null;
    }

    /**
     * Adds a new employee with the next free ID (E2000, E2001, ...).
     * @param array<string, mixed> $record validated record
     */
    public function create(array $record, ?string $name): string
    {
        $last = $this->pdo->query("SELECT MAX(CAST(SUBSTR(id, 2) AS INTEGER)) FROM employees WHERE id LIKE 'E%'")->fetchColumn();
        $id = 'E' . max(2000, (int) $last + 1);                     // new records start at E2000
        $this->pdo->prepare('INSERT INTO employees (id, name, record, source, created_at) VALUES (?, ?, ?, ?, ?)')
            ->execute([$id, $name, json_encode($record), 'Added by HR', gmdate('c')]);
        return $id;
    }

    public function delete(string $id): bool
    {
        $q = $this->pdo->prepare('DELETE FROM employees WHERE id = ?');
        $q->execute([$id]);
        return $q->rowCount() > 0;
    }

    public function count(string $table): int
    {
        if (!in_array($table, ['employees', 'users', 'predictions'], true)) {   // never build SQL from user input
            throw new \InvalidArgumentException('Unknown table');
        }
        return (int) $this->pdo->query("SELECT COUNT(*) FROM $table")->fetchColumn();
    }

    /**
     * Saves one risk assessment for the logged-in user.
     * @param array<string, mixed> $record
     */
    public function savePrediction(int $userId, ?string $employeeId, ?string $label, array $record, float $probability,
                                   string $riskLevel, string $advice, string $modelVersion): int
    {
        $this->pdo->prepare('INSERT INTO predictions (user_id, employee_id, label, record, probability, risk_level, advice,
                             model_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$userId, $employeeId, $label, json_encode($record), $probability, $riskLevel, $advice, $modelVersion, gmdate('c')]);
        return (int) $this->pdo->lastInsertId();
    }

    /** @return list<array<string, mixed>> the user's saved assessments, newest first */
    public function predictions(int $userId, int $limit = 100): array
    {
        $q = $this->pdo->prepare('SELECT id, employee_id, label, probability, risk_level, advice, model_version, created_at
                                  FROM predictions WHERE user_id = ? ORDER BY id DESC LIMIT ?');
        $q->bindValue(1, $userId, PDO::PARAM_INT);
        $q->bindValue(2, $limit, PDO::PARAM_INT);
        $q->execute();
        return array_map(fn(array $r) => ['id' => (int) $r['id'], 'probability' => (float) $r['probability']] + $r, $q->fetchAll());
    }
}
