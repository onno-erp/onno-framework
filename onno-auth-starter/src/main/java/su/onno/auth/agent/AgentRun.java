package su.onno.auth.agent;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import su.onno.agent.spi.AgentTool;
import su.onno.auth.agent.AgentProvider.ToolCall;
import su.onno.error.OnnoException;

import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import static su.onno.auth.agent.AgentHttp.failure;

/**
 * One reply in the making: the model's turns and the tools it calls in between. It runs on the
 * request's thread; {@link #stop()} comes from another request.
 */
final class AgentRun {
    private static final Logger log = LoggerFactory.getLogger(AgentRun.class);
    /** Enough to look a few things up one after another; the last turn has to answer. */
    private static final int MAX_TURNS = 8;
    private static final ObjectMapper JSON = new ObjectMapper();

    /** What the user may watch while the reply is being written. */
    interface Listener {
        Listener SILENT = new Listener() {};

        default void text(String piece) {}
        /** @param subject what the tool looks at ({@code documents/orders}, a register name), or {@code null} */
        default void activity(String tool, String subject) {}
        default void open(String link) {}
    }

    private Thread waiting;
    private boolean stopped;

    /** Ends the reply where it is. Only waiting for the provider is cut short, never a running query. */
    synchronized void stop() {
        stopped = true;
        if (waiting != null) waiting.interrupt();
    }

    /** The finished reply, or as much of it as there was when the user stopped it. */
    String reply(AgentProvider.Exchange exchange, List<AgentTool> tools, Listener listener) {
        var answer = new StringBuilder();
        var opened = new String[1];
        try {
            for (int turn = 1; ; turn++) {
                boolean toolsAllowed = turn < MAX_TURNS;
                int before = answer.length();
                var calls = whileWaiting(() -> exchange.next(toolsAllowed, piece -> outsideWaiting(() -> {
                    // What the model said before a tool call and after it are separate paragraphs.
                    String text = before > 0 && answer.length() == before ? "\n\n" + piece : piece;
                    answer.append(text);
                    listener.text(text);
                })));
                if (calls.isEmpty() || !toolsAllowed) break;
                for (ToolCall call : calls) {
                    throwIfStopped();
                    var result = call(tools, call, listener);
                    if (result.openLink() != null) {
                        opened[0] = result.openLink();
                        listener.open(result.openLink());
                    }
                    exchange.answer(call, result.content());
                }
            }
        } catch (Stopped stop) {
            if (answer.toString().isBlank()) throw failure(HttpStatus.CONFLICT, "agent.error.stopped");
        }
        if (answer.toString().isBlank()) {
            // Some models open the screen and consider that an answer. It is one.
            if (opened[0] == null) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
            answer.append("[↗](").append(opened[0]).append(')');
        }
        return answer.toString();
    }

    private static AgentTool.Result call(List<AgentTool> tools, ToolCall call, Listener listener) {
        var tool = tools.stream().filter(candidate -> candidate.name().equals(call.name())).findFirst().orElse(null);
        if (tool == null) return error("There is no tool named " + call.name());
        Map<String, Object> arguments;
        try {
            arguments = call.arguments().isBlank() ? Map.of()
                    : JSON.readValue(call.arguments(), new TypeReference<Map<String, Object>>() {});
        } catch (JsonProcessingException e) {
            return error("The arguments are not valid JSON");
        }
        listener.activity(tool.name(), subject(arguments));
        try {
            return tool.handler().apply(arguments);
        } catch (OnnoException e) {
            if (e.kind() != OnnoException.Kind.INTERNAL) return error(e.getMessage() == null ? e.code() : e.getMessage());
            log.warn("Agent tool {} failed", tool.name(), e);
        } catch (IllegalArgumentException e) {
            return error(e.getMessage());
        } catch (RuntimeException e) {
            log.warn("Agent tool {} failed", tool.name(), e);
        }
        return error("The lookup failed");
    }

    private static AgentTool.Result error(String message) {
        try {
            return AgentTool.Result.of(JSON.writeValueAsString(Map.of("error", message == null ? "Invalid request" : message)));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String subject(Map<String, Object> arguments) {
        if (arguments.get("entity") instanceof String entity) return entity;
        if (arguments.get("entities") instanceof List<?> entities && !entities.isEmpty()) return String.valueOf(entities.getFirst());
        if (arguments.get("register") instanceof String register) return register;
        if (!(arguments.get("link") instanceof String link)) return null;
        String[] parts = link.replaceFirst("^onno://", "").split("[/?]");
        return parts.length < 2 ? null : parts[0] + "/" + parts[1];
    }

    private <T> T whileWaiting(Supplier<T> request) {
        synchronized (this) {
            throwIfStopped();
            waiting = Thread.currentThread();
        }
        try {
            return request.get();
        } catch (RuntimeException e) {
            synchronized (this) {
                if (stopped) throw new Stopped();
            }
            throw e;
        } finally {
            endWaiting();
        }
    }

    /** Runs {@code work} where a stop does not interrupt it: a write to the user's browser would break. */
    private void outsideWaiting(Runnable work) {
        endWaiting();
        throwIfStopped();
        work.run();
        synchronized (this) {
            throwIfStopped();
            waiting = Thread.currentThread();
        }
    }

    private synchronized void endWaiting() {
        waiting = null;
        Thread.interrupted();
    }

    private synchronized void throwIfStopped() {
        if (stopped) throw new Stopped();
    }

    private static final class Stopped extends RuntimeException {
        Stopped() { super(null, null, false, false); }
    }
}
