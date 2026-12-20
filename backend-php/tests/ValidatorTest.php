<?php
declare(strict_types=1);

namespace CertiHR\Tests;

use CertiHR\Validator;
use PHPUnit\Framework\TestCase;

/** Input validation: bad employee records must be rejected with a clear message. */
final class ValidatorTest extends TestCase
{
    private Validator $validator;

    protected function setUp(): void
    {
        $this->validator = new Validator(Fixtures::metadata());
    }

    /** @return string[] problems found for a record */
    private function problems(mixed $record): array
    {
        return $this->validator->check($record)[1];
    }

    public function testValidRecordPasses(): void
    {
        $this->assertSame([], $this->problems(Fixtures::record()));
    }

    public function testEmptyRecordIsRejected(): void
    {
        $this->assertGreaterThanOrEqual(30, count($this->problems([])));
    }

    public function testListIsRejected(): void
    {
        $this->assertSame(['Expected one employee as a JSON object'], $this->problems([1, 2, 3]));
    }

    public function testSurveyAnswerOutsideScale(): void
    {
        $this->assertNotEmpty(preg_grep('/JobSatisfaction must be between/', $this->problems(['JobSatisfaction' => 7] + Fixtures::record())));
    }

    public function testUnknownCategory(): void
    {
        $this->assertNotEmpty(preg_grep('/OverTime must be one of/', $this->problems(['OverTime' => 'Maybe'] + Fixtures::record())));
    }

    public function testTextInNumberField(): void
    {
        $this->assertNotEmpty(preg_grep('/MonthlyIncome must be a number/', $this->problems(['MonthlyIncome' => 'abc'] + Fixtures::record())));
    }

    public function testUnknownField(): void
    {
        $this->assertNotEmpty(preg_grep('/Unknown fields/', $this->problems(Fixtures::record() + ['Salary' => 5])));
    }

    public function testYearsAtCompanyCannotExceedCareer(): void
    {
        $bad = ['YearsAtCompany' => 30, 'TotalWorkingYears' => 5] + Fixtures::record();
        $this->assertContains('YearsAtCompany cannot be larger than TotalWorkingYears', $this->problems($bad));
    }
}
