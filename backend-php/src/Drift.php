<?php
declare(strict_types=1);

namespace CertiHR;

/**
 * MLOps monitoring: compares a new batch of employees with the training data using the
 * Population Stability Index (PSI). PSI < 0.10 = stable, 0.10-0.25 = watch, > 0.25 = retrain.
 */
final class Drift
{
    public static function psi(array $reference, array $values): float
    {
        $edges = $reference['edges'];
        $expected = $reference['share'];
        $bins = count($expected);
        $counts = array_fill(0, $bins, 0);
        foreach ($values as $v) {
            $i = 0;
            while ($i < $bins - 1 && $v >= $edges[$i + 1]) {
                $i++;
            }
            $counts[$i]++;
        }
        $n = max(1, count($values));
        $psi = 0.0;
        foreach ($expected as $i => $e) {
            $a = max($counts[$i] / $n, 1e-4);
            $e = max($e, 1e-4);
            $psi += ($a - $e) * log($a / $e);
        }
        return $psi;
    }

    public static function report(array $driftReference, array $records): array
    {
        $features = [];
        foreach ($driftReference as $col => $ref) {
            $values = array_map(fn($r) => (float) $r[$col], $records);
            $psi = round(self::psi($ref, $values), 4);
            $features[] = ['feature' => $col, 'psi' => $psi,
                           'status' => $psi > 0.25 ? 'retrain' : ($psi > 0.10 ? 'watch' : 'stable')];
        }
        usort($features, fn($a, $b) => $b['psi'] <=> $a['psi']);
        $worst = $features[0]['status'] ?? 'stable';
        return ['status' => $worst, 'rows' => count($records), 'features' => $features,
                'note' => count($records) < 50 ? 'Small batch: PSI is only a rough signal below 50 rows' : null];
    }
}
