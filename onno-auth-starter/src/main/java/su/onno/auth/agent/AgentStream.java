package su.onno.auth.agent;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/** Writes a reply to the browser as server-sent events while it is being made. */
final class AgentStream implements AgentRun.Listener {
    /** Well under the minute after which proxies give up on a silent response. */
    private static final long SILENCE_NANOS = Duration.ofSeconds(10).toNanos();

    private final HttpServletResponse response;
    private final ObjectMapper json;
    private boolean gone;
    private long lastWrite = System.nanoTime();

    AgentStream(HttpServletResponse response, ObjectMapper json) {
        this.response = response;
        this.json = json;
        response.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        // Without it nginx holds the reply back until it is complete.
        response.setHeader("X-Accel-Buffering", "no");
    }

    @Override
    public void text(String piece) {
        send("text", Map.of("text", piece));
    }

    @Override
    public void activity(String tool, String subject) {
        var data = new LinkedHashMap<String, Object>();
        data.put("tool", tool);
        if (subject != null) data.put("subject", subject);
        send("activity", data);
    }

    @Override
    public void open(String link) {
        send("open", Map.of("link", link));
    }

    /** A comment, which the browser ignores, so that nothing in between takes a thinking model for a dead one. */
    @Override
    public void working() {
        if (System.nanoTime() - lastWrite > SILENCE_NANOS) write(": working\n\n");
    }

    /** A browser that went away does not end the reply: it is saved, and there when the user returns. */
    void send(String event, Object data) {
        String body;
        try {
            body = json.writeValueAsString(data);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
        write("event: " + event + "\ndata: " + body + "\n\n");
    }

    private void write(String text) {
        if (gone) return;
        lastWrite = System.nanoTime();
        try {
            var out = response.getOutputStream();
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.flush();
        } catch (IOException e) {
            gone = true;
        }
    }
}
