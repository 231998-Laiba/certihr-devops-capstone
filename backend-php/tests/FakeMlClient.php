<?php
declare(strict_types=1);

namespace CertiHR\Tests;

use CertiHR\MlClient;
use CertiHR\MlServiceException;

/**
 * Stand-in for the Python ML service in unit tests (no network needed).
 * It answers with the REAL scikit-learn probabilities saved by training/train.py in fixtures.json.
 */
final class FakeMlClient extends MlClient
{
    /** @var array<string, float> probability by record (JSON of the record) */
    private array $known = [];
    public bool $down = false;      // set to true to simulate a crashed ML service
    public int $calls = 0;          // how many predict calls were made

    public function __construct()
    {
        parent::__construct('http://fake');
        foreach (Fixtures::data()['team'] as $e) {
            $this->known[self::key($e['record'])] = (float) $e['probability'];
        }
    }

    /** @param array<string, mixed> $record */
    private static function key(array $record): string
    {
        ksort($record);
        return json_encode(array_map(fn($v) => is_numeric($v) ? (float) $v : $v, $record));
    }

    private function check(): void
    {
        if ($this->down) {
            throw new MlServiceException('The ML service is not reachable at http://fake');
        }
    }

    public function health(): array
    {
        $this->check();
        return ['status' => 'ok', 'model_version' => Fixtures::metadata()['version']];
    }

    public function metadata(): array
    {
        $this->check();
        return Fixtures::metadata();
    }

    public function report(): array
    {
        $this->check();
        return ['champion' => Fixtures::metadata()['champion']];
    }

    public function registry(): array
    {
        $this->check();
        return ['versions' => []];
    }

    public function predict(array $records, bool $explain = false): array
    {
        $this->check();
        $this->calls++;
        $out = [];
        foreach ($records as $r) {
            $p = $this->known[self::key($r)] ?? 0.5;              // unknown (new) employee: fixed 50%
            $item = ['probability' => $p, 'risk_level' => $p < 0.3 ? 'Low' : ($p < 0.6 ? 'Medium' : 'High'), 'will_leave' => $p >= 0.5];
            if ($explain) {
                $item['drivers'] = [['feature' => 'OverTime', 'value' => $r['OverTime'], 'typical' => 'No', 'effect' => 0.1]];
            }
            $out[] = $item;
        }
        return $out;
    }
}
