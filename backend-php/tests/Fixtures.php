<?php
declare(strict_types=1);

namespace CertiHR\Tests;

/** Loads the test data written by ml-service/training/train.py (real results, not made up). */
final class Fixtures
{
    /** @var ?array<string, mixed> */
    private static ?array $data = null;
    /** @var ?array<string, mixed> */
    private static ?array $meta = null;

    /** @return array<string, mixed> employees with sklearn probabilities, the 294-employee team and the Python plan */
    public static function data(): array
    {
        return self::$data ??= json_decode((string) file_get_contents(__DIR__ . '/fixtures/fixtures.json'), true);
    }

    /** @return array<string, mixed> same content as GET /metadata of the ML service */
    public static function metadata(): array
    {
        return self::$meta ??= json_decode((string) file_get_contents(__DIR__ . '/fixtures/metadata.json'), true);
    }

    /** @return array<string, mixed> one valid employee record */
    public static function record(int $i = 0): array
    {
        return self::data()['employees'][$i]['input'];
    }
}
