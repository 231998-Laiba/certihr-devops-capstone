<?php
declare(strict_types=1);

namespace CertiHR;

use PDO;

/**
 * Registration, login and logout for HR users.
 *
 * - Passwords are stored with password_hash() (bcrypt), never as plain text.
 * - Login returns a random token; the app sends it back as "Authorization: Bearer <token>".
 * - Only a SHA-256 hash of the token is stored, so a stolen database does not reveal live tokens.
 */
final class AuthService
{
    public function __construct(private PDO $pdo, private int $sessionHours = 8)
    {
    }

    /**
     * @param mixed $in request body
     * @return array{0: ?array<string, mixed>, 1: string[]} [user, problems]
     */
    public function register(mixed $in): array
    {
        $name = is_array($in) ? trim((string) ($in['name'] ?? '')) : '';
        $email = is_array($in) ? strtolower(trim((string) ($in['email'] ?? ''))) : '';
        $password = is_array($in) ? (string) ($in['password'] ?? '') : '';
        $problems = [];
        if (mb_strlen($name) < 2 || mb_strlen($name) > 80) {
            $problems[] = 'name must be 2 to 80 characters';
        }
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $problems[] = 'email is not valid';
        }
        if (strlen($password) < 8) {
            $problems[] = 'password must be at least 8 characters';
        }
        if ($problems) {
            return [null, $problems];
        }
        $exists = $this->pdo->prepare('SELECT 1 FROM users WHERE email = ?');
        $exists->execute([$email]);
        if ($exists->fetchColumn()) {
            return [null, ['an account with this email already exists']];
        }
        $insert = $this->pdo->prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)');
        $insert->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT), gmdate('c')]);
        return [['id' => (int) $this->pdo->lastInsertId(), 'name' => $name, 'email' => $email], []];
    }

    /**
     * Checks email + password and creates a session token.
     * @return ?array{token: string, user: array<string, mixed>} null when the login is wrong
     */
    public function login(mixed $in): ?array
    {
        $email = is_array($in) ? strtolower(trim((string) ($in['email'] ?? ''))) : '';
        $password = is_array($in) ? (string) ($in['password'] ?? '') : '';
        $find = $this->pdo->prepare('SELECT id, name, email, password_hash FROM users WHERE email = ?');
        $find->execute([$email]);
        $user = $find->fetch();
        if (!$user || !password_verify($password, $user['password_hash'])) {
            return null;                                     // same answer for "no user" and "wrong password"
        }
        $token = bin2hex(random_bytes(32));                  // 64 random hex characters
        $this->pdo->prepare('DELETE FROM sessions WHERE expires_at < ?')->execute([time()]);  // tidy old sessions
        $this->pdo->prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
            ->execute([hash('sha256', $token), $user['id'], time() + $this->sessionHours * 3600]);
        unset($user['password_hash']);
        $user['id'] = (int) $user['id'];
        return ['token' => $token, 'user' => $user];
    }

    /** @return ?array<string, mixed> the logged-in user for this token, or null */
    public function userFromToken(?string $token): ?array
    {
        if ($token === null || $token === '') {
            return null;
        }
        $find = $this->pdo->prepare('SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
                                     WHERE s.token_hash = ? AND s.expires_at > ?');
        $find->execute([hash('sha256', $token), time()]);
        $user = $find->fetch();
        if (!$user) {
            return null;
        }
        $user['id'] = (int) $user['id'];
        return $user;
    }

    public function logout(string $token): void
    {
        $this->pdo->prepare('DELETE FROM sessions WHERE token_hash = ?')->execute([hash('sha256', $token)]);
    }
}
