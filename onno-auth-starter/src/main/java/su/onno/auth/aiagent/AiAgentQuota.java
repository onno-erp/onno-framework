package su.onno.auth.aiagent;

import org.springframework.http.HttpStatus;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;

import static su.onno.auth.aiagent.AiAgentHttp.failure;

/** Per-user server-key budgets across browser sessions on this application instance. */
final class AiAgentQuota {
    private final Map<String, Usage> users = new HashMap<>();
    private long day = -1;

    private final int perMinute;
    private final int perDay;

    AiAgentQuota(int perMinute, int perDay) {
        if (perMinute < 0 || perDay < 0) throw new IllegalArgumentException("AI request limits must be non-negative");
        this.perMinute = perMinute;
        this.perDay = perDay;
    }

    synchronized void acquire(String owner, Instant now) {
        if (perMinute == 0 && perDay == 0) return;
        long minute = now.getEpochSecond() / 60;
        if (day != minute / 1440) {
            day = minute / 1440;
            users.clear();
        }
        Usage usage = users.computeIfAbsent(owner, ignored -> new Usage());
        if (usage.minute != minute) {
            usage.minute = minute;
            usage.recent = 0;
        }
        if ((perMinute > 0 && usage.recent >= perMinute) || (perDay > 0 && usage.daily >= perDay)) {
            throw failure(HttpStatus.TOO_MANY_REQUESTS, "aiagent.error.rate");
        }
        usage.recent++;
        usage.daily++;
    }

    private static final class Usage {
        long minute;
        int recent;
        int daily;
    }
}
