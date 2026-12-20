<?php
declare(strict_types=1);

namespace CertiHR;

/** Thrown when the Python ML service cannot be reached or returns an error (the API answers 502). */
final class MlServiceException extends \RuntimeException
{
}
