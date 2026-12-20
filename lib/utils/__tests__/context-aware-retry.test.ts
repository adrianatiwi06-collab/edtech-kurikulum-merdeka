import {
  executeWithContextAwareRetry,
  isTransientServiceError,
  RetryStrategy,
} from '../context-aware-retry';

describe('context-aware retry for temporary service errors', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('retries a 503 with the same prompt strategy before failing', async () => {
    jest.useFakeTimers();
    const serviceError = new Error(
      '[503 Service Unavailable] This model is currently experiencing high demand.'
    );
    const generate = jest.fn().mockRejectedValue(serviceError);

    const result = executeWithContextAwareRetry(generate, {
      backoffMs: 0,
      transientRetries: 2,
    });

    const rejectionAssertion = expect(result).rejects.toBe(serviceError);
    await jest.runAllTimersAsync();
    await rejectionAssertion;

    expect(generate).toHaveBeenCalledTimes(3);
    expect(generate.mock.calls).toEqual([
      [RetryStrategy.NORMAL, 0],
      [RetryStrategy.NORMAL, 0],
      [RetryStrategy.NORMAL, 0],
    ]);
  });

  it('recognizes temporary service errors but not missing-model errors', () => {
    expect(isTransientServiceError(new Error('[503 Service Unavailable]'))).toBe(true);
    expect(isTransientServiceError(new Error('[404 Not Found]'))).toBe(false);
  });
});
