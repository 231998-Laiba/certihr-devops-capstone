<?php
declare(strict_types=1);

namespace CertiHR;

/** Checks an employee record against the schema exported by the training pipeline. */
final class Validator
{
    public function __construct(private array $bundle)
    {
    }

    /** @return array{0: array, 1: string[]} cleaned record and a list of problems */
    public function check(mixed $data): array
    {
        if (!is_array($data) || ($data !== [] && array_is_list($data))) {
            return [[], ['Expected one employee as a JSON object']];
        }
        $schema = $this->bundle['schema'];
        $problems = [];
        $clean = [];
        $unknown = array_diff(array_keys($data), $this->bundle['raw_inputs'], ['EmployeeId', 'EmployeeNumber', 'EmployeeCount', 'Over18', 'StandardHours', 'Attrition', 'Name']);
        if ($unknown) {
            $problems[] = 'Unknown fields: ' . implode(', ', $unknown);
        }
        foreach ($this->bundle['raw_inputs'] as $col) {
            if (!array_key_exists($col, $data) || $data[$col] === '' || $data[$col] === null) {
                $problems[] = "$col is missing";
                continue;
            }
            $rule = $schema[$col];
            $v = $data[$col];
            if ($rule['type'] === 'category') {
                if (!in_array((string) $v, $rule['values'], true)) {
                    $problems[] = "$col must be one of: " . implode(', ', $rule['values']);
                }
                $clean[$col] = (string) $v;
                continue;
            }
            if (!is_numeric($v) || !is_finite((float) $v)) {
                $problems[] = "$col must be a number";
                continue;
            }
            $num = (float) $v;
            if ($rule['integer'] && floor($num) != $num) {
                $problems[] = "$col must be a whole number";
            }
            if ($num < $rule['min']) {
                $problems[] = "$col must be at least {$rule['min']}";
            }
            if ($rule['max'] <= 5 && ($num < $rule['min'] || $num > $rule['max'])) {
                // rating scales (1-4 survey answers, 1-5 levels) must stay inside their scale
                $problems[] = "$col must be between {$rule['min']} and {$rule['max']}";
            }
            $clean[$col] = $num;
        }
        if (!$problems && $clean['TotalWorkingYears'] < $clean['YearsAtCompany']) {
            $problems[] = 'YearsAtCompany cannot be larger than TotalWorkingYears';
        }
        return [$clean, $problems];
    }
}
