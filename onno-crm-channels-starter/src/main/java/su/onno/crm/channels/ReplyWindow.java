package su.onno.crm.channels;

import java.time.Duration;
import java.time.Instant;

/** Whether the provider's 24-hour reply window is still open. */
public final class ReplyWindow {
    private static final Duration LENGTH = Duration.ofHours(24);

    private ReplyWindow() {}

    public static boolean isOpen(Instant lastInbound, Instant now) {
        return lastInbound != null && lastInbound.isAfter(now.minus(LENGTH));
    }
}
