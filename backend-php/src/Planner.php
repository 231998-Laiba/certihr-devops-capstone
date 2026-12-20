<?php
declare(strict_types=1);

namespace CertiHR;

/**
 * NOVELTY: Keep-or-Replace budget planner (two-pot budget).
 *
 * HR has to pay for two things next year:
 *   Pot 1 "Keep"    - retention packages for employees worth keeping,
 *   Pot 2 "Reserve" - money to hire replacements for the people who still leave.
 *
 * Steps (simple maths, no black box):
 *   1. Replacement cost of each employee  R = share(job level) x annual salary.
 *   2. Package cost                       c = package share x annual salary.
 *   3. A package lowers the leave chance from p to p x (1 - effectiveness).
 *      Expected saving of a package = p x effectiveness x R - c. Only positive ones are considered.
 *   4. Hiring reserve that is enough with e.g. 90% confidence:
 *         mean = sum(R x p),  sd = sqrt(sum(R^2 x p x (1-p))),  reserve = mean + z x sd
 *      (the number of leavers is a sum of many yes/no events, so it is close to a normal curve).
 *   5. Add packages one by one (best value per dollar first) and keep the split where
 *      Keep + Reserve is the smallest. That is the budget HR should ask for.
 */
final class Planner
{
    public const DEFAULTS = [
        'replacement_share_by_level' => ['1' => 0.5, '2' => 0.5, '3' => 0.75, '4' => 1.0, '5' => 1.0],
        'package_share' => 0.10,
        'effectiveness' => 0.30,
        'confidence' => 0.90,
    ];
    public const Z = ['0.8' => 0.8416, '0.9' => 1.2816, '0.95' => 1.6449, '0.99' => 2.3263];

    /** Checks the settings sent by the app. @return array{0: array, 1: string[]} */
    public static function settings(?array $in): array
    {
        $s = self::DEFAULTS;
        $problems = [];
        $in ??= [];
        foreach (['package_share' => [0, 1], 'effectiveness' => [0, 0.9]] as $k => [$lo, $hi]) {
            if (array_key_exists($k, $in)) {
                if (!is_numeric($in[$k]) || $in[$k] < $lo || $in[$k] > $hi) {
                    $problems[] = "$k must be between $lo and $hi";
                } else {
                    $s[$k] = (float) $in[$k];
                }
            }
        }
        if (array_key_exists('confidence', $in)) {
            $key = rtrim(rtrim(sprintf('%.2f', (float) $in['confidence']), '0'), '.');
            if (!isset(self::Z[$key])) {
                $problems[] = 'confidence must be 0.8, 0.9, 0.95 or 0.99';
            } else {
                $s['confidence'] = (float) $key;
            }
        }
        if (isset($in['replacement_share_by_level'])) {
            foreach ((array) $in['replacement_share_by_level'] as $lvl => $v) {
                if (!isset($s['replacement_share_by_level'][(string) $lvl]) || !is_numeric($v) || $v < 0 || $v > 3) {
                    $problems[] = "replacement share for level $lvl must be between 0 and 3";
                } else {
                    $s['replacement_share_by_level'][(string) $lvl] = (float) $v;
                }
            }
        }
        return [$s, $problems];
    }

    public static function z(float $confidence): float
    {
        return self::Z[rtrim(rtrim(sprintf('%.2f', $confidence), '0'), '.')];
    }

    /** Standard normal cumulative probability (Abramowitz & Stegun 7.1.26, error < 1.5e-7). */
    public static function phi(float $x): float
    {
        $t = 1 / (1 + 0.3275911 * abs($x) / M_SQRT2);
        $y = 1 - ((((1.061405429 * $t - 1.453152027) * $t + 1.421413741) * $t - 0.284496736) * $t + 0.254829592) * $t * exp(-$x * $x / 2);
        return $x >= 0 ? 0.5 * (1 + $y) : 0.5 * (1 - $y);
    }

    /** @return array{mean: float, sd: float, reserve: float} */
    public static function reserve(array $p, array $R, float $z): array
    {
        $mean = $var = 0.0;
        foreach ($p as $i => $pi) {
            $mean += $R[$i] * $pi;
            $var += $R[$i] ** 2 * $pi * (1 - $pi);
        }
        $sd = sqrt($var);
        return ['mean' => $mean, 'sd' => $sd, 'reserve' => $mean + $z * $sd];
    }

    /**
     * @param array $employees list of ['id'=>..., 'record'=>[...], 'probability'=>float]
     * @param float|null $budget optional budget HR already has; we say how likely it is to be enough
     */
    public static function plan(array $employees, array $s, ?float $budget = null): array
    {
        $z = self::z($s['confidence']);
        $e = $s['effectiveness'];
        $p = $R = $c = [];
        foreach ($employees as $i => $emp) {
            $annual = 12 * (float) $emp['record']['MonthlyIncome'];
            $level = (string) (int) $emp['record']['JobLevel'];
            $p[$i] = (float) $emp['probability'];
            $R[$i] = $s['replacement_share_by_level'][$level] * $annual;
            $c[$i] = $s['package_share'] * $annual;
        }
        // candidates: packages that pay for themselves on average, best value per dollar first
        $cand = [];
        foreach ($p as $i => $pi) {
            $gain = $pi * $e * $R[$i] - $c[$i];
            if ($gain > 0 && $c[$i] > 0) {
                $cand[] = ['i' => $i, 'gain' => $gain, 'ratio' => $gain / $c[$i]];
            }
        }
        usort($cand, fn($a, $b) => $b['ratio'] <=> $a['ratio']);

        $q = $p;
        $start = self::reserve($q, $R, $z);
        $curve = [['employees' => 0, 'keep' => 0.0, 'reserve' => $start['reserve'], 'total' => $start['reserve']]];
        $best = $curve[0];
        $keep = 0.0;
        foreach ($cand as $k => $x) {
            $q[$x['i']] = $p[$x['i']] * (1 - $e);
            $keep += $c[$x['i']];
            $r = self::reserve($q, $R, $z)['reserve'];
            $row = ['employees' => $k + 1, 'keep' => $keep, 'reserve' => $r, 'total' => $keep + $r];
            $curve[] = $row;
            if ($row['total'] < $best['total']) {
                $best = $row;
            }
        }
        // final state of the chosen plan
        $q = $p;
        $chosen = [];
        foreach (array_slice($cand, 0, $best['employees']) as $x) {
            $i = $x['i'];
            $q[$i] = $p[$i] * (1 - $e);
            $chosen[] = ['id' => $employees[$i]['id'], 'role' => $employees[$i]['record']['JobRole'],
                         'department' => $employees[$i]['record']['Department'],
                         'probability' => round($p[$i], 4), 'probability_after' => round($q[$i], 4),
                         'package_cost' => round($c[$i]), 'replacement_cost' => round($R[$i]),
                         'expected_saving' => round($x['gain'])];
        }
        $after = self::reserve($q, $R, $z);
        $leaversBefore = array_sum($p);
        $leaversAfter = array_sum($q);

        $out = [
            'settings' => $s,
            'team_size' => count($employees),
            'keep_pot' => round($best['keep']),
            'reserve_pot' => round($after['reserve']),
            'total_budget' => round($best['keep'] + $after['reserve']),
            'do_nothing_budget' => round($start['reserve']),
            'saving_vs_do_nothing' => round($start['reserve'] - $best['keep'] - $after['reserve']),
            'expected_replacement_cost_before' => round($start['mean']),
            'expected_replacement_cost_after' => round($after['mean']),
            'expected_leavers_before' => round($leaversBefore, 1),
            'expected_leavers_after' => round($leaversAfter, 1),
            'packages' => count($chosen),
            'chosen' => $chosen,
            'curve' => array_map(fn($r) => array_map(fn($v) => round($v), $r), $curve),
        ];
        if ($budget !== null) {
            // chance that the given budget is enough, with and without the plan
            $enough = fn(float $keepPot, array $res) => $res['sd'] > 0 ? self::phi(($budget - $keepPot - $res['mean']) / $res['sd']) : (float) ($budget >= $keepPot + $res['mean']);
            $out['budget_check'] = ['budget' => round($budget),
                                    'chance_enough_with_plan' => round($enough($best['keep'], $after), 4),
                                    'chance_enough_doing_nothing' => round($enough(0.0, $start), 4)];
        }
        return $out;
    }

    /**
     * Keep-or-replace numbers for ONE employee with the given settings (shown on the employee profile).
     * @param array<string, mixed> $record
     * @param array<string, mixed> $s
     * @return array<string, mixed>
     */
    public static function keepOrReplace(array $record, float $p, array $s = self::DEFAULTS): array
    {
        $annual = 12 * (float) $record['MonthlyIncome'];                                   // yearly salary
        $R = (float) $s['replacement_share_by_level'][(string) (int) $record['JobLevel']] * $annual;  // cost to replace
        $c = (float) $s['package_share'] * $annual;                                          // cost of a retention package
        $gain = $p * (float) $s['effectiveness'] * $R - $c;                                  // expected saving of the package
        return ['replacement_cost' => round($R), 'package_cost' => round($c), 'expected_loss' => round($p * $R),
                'expected_saving_of_package' => round($gain), 'advice' => $gain > 0 ? 'keep' : 'reserve'];
    }
}
