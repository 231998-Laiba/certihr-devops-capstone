<?php
declare(strict_types=1);

namespace CertiHR\Tests;

use CertiHR\Drift;
use CertiHR\Planner;
use PHPUnit\Framework\TestCase;

/** NOVELTY tests: the PHP Keep-or-Replace planner must give the same plan as the Python research code. */
final class PlannerTest extends TestCase
{
    /** @return array<string, mixed> */
    private function defaultPlan(): array
    {
        return Planner::plan(Fixtures::data()['team'], Planner::DEFAULTS);
    }

    public function testPlanMatchesPythonToTheDollar(): void
    {
        $py = Fixtures::data()['plan'];
        $plan = $this->defaultPlan();
        $this->assertEqualsWithDelta($py['total'], $plan['total_budget'], 1.0);
        $this->assertEqualsWithDelta($py['keep_pot'], $plan['keep_pot'], 1.0);
        $this->assertEqualsWithDelta($py['reserve_pot'], $plan['reserve_pot'], 1.0);
        $this->assertSame($py['employees'], $plan['packages']);
    }

    public function testPlanIsNeverWorseThanDoingNothing(): void
    {
        $plan = $this->defaultPlan();
        $this->assertLessThanOrEqual($plan['do_nothing_budget'], $plan['total_budget']);
        $this->assertEqualsWithDelta($plan['total_budget'], $plan['keep_pot'] + $plan['reserve_pot'], 1.0);
        $this->assertLessThan($plan['expected_leavers_before'], $plan['expected_leavers_after']);
    }

    public function testEveryChosenPackagePaysForItself(): void
    {
        foreach ($this->defaultPlan()['chosen'] as $c) {
            $this->assertGreaterThan(0, $c['expected_saving']);
        }
    }

    public function testNoPackagesWhenTheyDoNotWork(): void
    {
        $plan = Planner::plan(Fixtures::data()['team'], ['effectiveness' => 0.0] + Planner::DEFAULTS);
        $this->assertSame(0, $plan['packages']);
    }

    public function testHigherConfidenceNeedsBiggerReserve(): void
    {
        $safer = Planner::plan(Fixtures::data()['team'], ['confidence' => 0.95] + Planner::DEFAULTS);
        $this->assertGreaterThan($this->defaultPlan()['reserve_pot'], $safer['reserve_pot']);
    }

    public function testBudgetEqualToPlanIsEnoughNinetyPercentOfTheTime(): void
    {
        $plan = $this->defaultPlan();
        $check = Planner::plan(Fixtures::data()['team'], Planner::DEFAULTS, (float) $plan['total_budget'])['budget_check'];
        $this->assertEqualsWithDelta(0.90, $check['chance_enough_with_plan'], 0.01);
    }

    public function testNormalCurve(): void
    {
        $this->assertEqualsWithDelta(0.5, Planner::phi(0), 1e-7);
        $this->assertEqualsWithDelta(0.9, Planner::phi(1.2816), 1e-4);
    }

    public function testWrongSettingsAreRejected(): void
    {
        [, $problems] = Planner::settings(['effectiveness' => 2, 'confidence' => 0.5]);
        $this->assertCount(2, $problems);
    }

    public function testKeepOrReplaceForOneEmployee(): void
    {
        $rec = ['MonthlyIncome' => 5000, 'JobLevel' => 2] + Fixtures::record();
        $k = Planner::keepOrReplace($rec, 0.8);
        $this->assertSame(30000.0, $k['replacement_cost']);   // 50% of 60,000 yearly salary
        $this->assertSame(6000.0, $k['package_cost']);        // 10% of 60,000
        $this->assertSame('keep', $k['advice']);              // 0.8 x 0.3 x 30,000 - 6,000 = 1,200 > 0
        $this->assertSame('reserve', Planner::keepOrReplace($rec, 0.1)['advice']);
    }

    public function testDriftPsi(): void
    {
        $ref = ['edges' => [0, 10, 20, 30], 'share' => [1 / 3, 1 / 3, 1 / 3]];
        $this->assertLessThan(0.01, Drift::psi($ref, [5, 15, 25, 6, 16, 26]));
        $this->assertGreaterThan(0.25, Drift::psi($ref, [29, 28, 27, 26, 25, 24]));
    }
}
