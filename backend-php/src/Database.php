<?php
declare(strict_types=1);

namespace CertiHR;

use PDO;

/**
 * SQLite database (one file, no separate database server needed).
 *
 * Tables
 *   users        HR staff accounts (password stored only as a bcrypt hash)
 *   sessions     login tokens (stored only as a SHA-256 hash, expire after a few hours)
 *   employees    employee records (seeded with the 294 held-out test employees of the dataset)
 *   predictions  risk assessments that HR saved ("result submission")
 */
final class Database
{
    public readonly PDO $pdo;

    /** @param string $path file path, or ":memory:" for tests */
    public function __construct(string $path)
    {
        if ($path !== ':memory:' && !is_dir(dirname($path))) {
            mkdir(dirname($path), 0775, true);                                  // create the data folder on first start
        }
        $this->pdo = new PDO('sqlite:' . $path);                                // open (or create) the database file
        $this->pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);   // errors become exceptions
        $this->pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC); // rows come back as arrays
        $this->pdo->exec('PRAGMA foreign_keys = ON');                           // enforce links between tables
        $this->pdo->exec('PRAGMA busy_timeout = 5000');                        // wait instead of failing if busy
        $this->migrate();
    }

    /** Creates the tables if they do not exist yet (safe to run on every start). */
    private function migrate(): void
    {
        $this->pdo->exec(<<<SQL
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS employees (
                id TEXT PRIMARY KEY,
                name TEXT,
                record TEXT NOT NULL,
                source TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS predictions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                employee_id TEXT,
                label TEXT,
                record TEXT NOT NULL,
                probability REAL NOT NULL,
                risk_level TEXT NOT NULL,
                advice TEXT NOT NULL,
                model_version TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
        SQL);
    }

    /**
     * Loads employees from a CSV file the first time (when the table is empty).
     * @return int number of employees added
     */
    public function seedEmployees(string $csvFile): int
    {
        if ((int) $this->pdo->query('SELECT COUNT(*) FROM employees')->fetchColumn() > 0 || !is_file($csvFile)) {
            return 0;                                                           // already seeded, or no file
        }
        $handle = fopen($csvFile, 'r');
        $header = fgetcsv($handle, escape: '');                                 // first line = column names
        $insert = $this->pdo->prepare('INSERT INTO employees (id, name, record, source, created_at) VALUES (?, NULL, ?, ?, ?)');
        $count = 0;
        $this->pdo->beginTransaction();                                        // one transaction = fast bulk insert
        while (($row = fgetcsv($handle, escape: '')) !== false) {
            if ($row === [null]) {
                continue;                                                       // skip empty lines
            }
            $rec = array_combine($header, $row);
            $id = $rec['EmployeeId'];
            unset($rec['EmployeeId']);
            foreach ($rec as $k => $v) {
                $rec[$k] = is_numeric($v) ? 0 + $v : $v;                       // "42" -> 42, text stays text
            }
            $insert->execute([$id, json_encode($rec), 'IBM HR dataset (held-out test split)', gmdate('c')]);
            $count++;
        }
        $this->pdo->commit();
        fclose($handle);
        return $count;
    }
}
