package su.onno.posting;

import java.time.Duration;
import java.util.concurrent.ThreadLocalRandom;

/**
 * How often {@link PostingEngine} repeats an operation the database aborted because of a concurrent
 * transaction (SQLSTATE {@code 40P01} deadlock or {@code 40001} serialization failure), and how long
 * it waits in between: a random time up to {@code baseDelay * 2^n}, at most {@code maxDelay}.
 *
 * @param maxAttempts attempts in total, including the first; 1 disables retrying
 */
public record PostingRetryPolicy(int maxAttempts, Duration baseDelay, Duration maxDelay) {

    public static final int DEFAULT_MAX_ATTEMPTS = 10;

    public PostingRetryPolicy {
        if (maxAttempts < 1) throw new IllegalArgumentException("maxAttempts must be at least 1");
        if (baseDelay.isNegative() || maxDelay.compareTo(baseDelay) < 0) {
            throw new IllegalArgumentException("Delays must satisfy 0 <= baseDelay <= maxDelay");
        }
    }

    /** {@code maxAttempts} attempts with the default waits of up to 10 ms, doubling up to 500 ms. */
    public static PostingRetryPolicy ofAttempts(int maxAttempts) {
        return new PostingRetryPolicy(maxAttempts, Duration.ofMillis(10), Duration.ofMillis(500));
    }

    /** The wait after the given failed attempt (1-based). */
    long delayNanos(int failedAttempt) {
        long limit = Math.min(maxDelay.toNanos(), baseDelay.toNanos() << Math.min(failedAttempt - 1, 20));
        return limit <= 0 ? 0 : ThreadLocalRandom.current().nextLong(limit + 1);
    }
}
