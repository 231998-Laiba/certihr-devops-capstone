<?php
declare(strict_types=1);

namespace CertiHR;

/**
 * Talks to the Python ML service over the Docker network (e.g. http://ml-service:5000).
 * PHP never computes the prediction itself: the real scikit-learn model in the ML service does.
 */
class MlClient
{
    public function __construct(private string $baseUrl, private int $timeoutSeconds = 20)
    {
    }

    /**
     * Sends a request and decodes the JSON answer.
     * @return array<string, mixed>
     * @throws MlServiceException when the service is down or answers with an error
     */
    protected function call(string $method, string $path, ?array $body = null): array
    {
        $context = stream_context_create(['http' => [
            'method' => $method,
            'header' => "Content-Type: application/json\r\nAccept: application/json\r\n",
            'content' => $body === null ? '' : json_encode($body),
            'timeout' => $this->timeoutSeconds,
            'ignore_errors' => true,                       // read the body of 4xx/5xx answers too
        ]]);
        $raw = @file_get_contents(rtrim($this->baseUrl, '/') . $path, false, $context);
        if ($raw === false) {
            throw new MlServiceException('The ML service is not reachable at ' . $this->baseUrl);
        }
        $status = 0;
        foreach ($http_response_header as $line) {         // first line looks like "HTTP/1.1 200 OK"
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
                $status = (int) $m[1];
            }
        }
        $data = json_decode($raw, true);
        if (!is_array($data)) {
            throw new MlServiceException('The ML service sent an invalid answer');
        }
        if ($status >= 400) {
            throw new MlServiceException('ML service error: ' . ($data['error'] ?? "HTTP $status"));
        }
        return $data;
    }

    /** @return array<string, mixed> */
    public function health(): array
    {
        return $this->call('GET', '/health');
    }

    /** @return array<string, mixed> schema, defaults, bands, drift reference, version */
    public function metadata(): array
    {
        return $this->call('GET', '/metadata');
    }

    /** @return array<string, mixed> */
    public function report(): array
    {
        return $this->call('GET', '/report');
    }

    /** @return array<string, mixed> */
    public function registry(): array
    {
        return $this->call('GET', '/registry');
    }

    /**
     * Scores employees with the real model.
     * @param list<array<string, mixed>> $records validated employee records
     * @return list<array<string, mixed>> one result per record: probability, risk_level, will_leave (+ drivers)
     */
    public function predict(array $records, bool $explain = false): array
    {
        return $this->call('POST', '/predict', ['employees' => $records, 'explain' => $explain])['results'];
    }
}
