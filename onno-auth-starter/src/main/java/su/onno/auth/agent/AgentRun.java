package su.onno.auth.agent;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import su.onno.agent.spi.AgentChange;
import su.onno.agent.spi.AgentTool;
import su.onno.auth.agent.AgentProvider.ToolCall;
import su.onno.error.OnnoException;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import static su.onno.auth.agent.AgentHttp.failure;

/**
 * One reply in the making: the model's turns and the tools it calls in between. It runs on the
 * caller's thread, either a chat request or a job. {@link #stop()} comes from another request.
 */
final class AgentRun {
    private static final Logger log = LoggerFactory.getLogger(AgentRun.class);
    /** Enough to look a few things up one after another; the last turn has to answer. */
    private static final int MAX_TURNS = 16;
    /** A single model turn can request many calls. */
    private static final int MAX_CALLS = 64;
    /** What a user can still look over. */
    private static final int MAX_CHANGES = 300;
    private static final ObjectMapper JSON = new ObjectMapper();

    /** What the user may watch while the reply is being written. */
    interface Listener {
        Listener SILENT = new Listener() {};

        default void text(String piece) {}
        /** @param subject what the tool looks at ({@code documents/orders}, a register name), or {@code null} */
        default void activity(String tool, String subject) {}
        /** The handler returned successfully. Rejected calls and tool errors are excluded. */
        default void completed(String tool) {}
        default void open(String link) {}
        /** The provider is still at it but has nothing to show yet. */
        default void working() {}
    }

    /**
     * @param error   why the reply breaks off, or {@code null} when it is all there
     * @param changes what the model proposes to do and what it has done; empty when nothing
     */
    record Reply(String text, String error, List<AgentChange> changes, String finalText) {}

    private Thread waiting;
    private boolean stopped;

    /** Ends the reply where it is. Only waiting for the provider is cut short, never a running query. */
    synchronized void stop() {
        stopped = true;
        if (waiting != null) waiting.interrupt();
    }

    synchronized boolean stopped() {
        return stopped;
    }

    /**
     * The finished reply, or as much of it as there was when the user stopped it or the provider
     * failed: what the user has already read is not taken away again.
     */
    Reply reply(AgentProvider.Exchange exchange, List<AgentTool> tools, Listener listener) {
        var answer = new StringBuilder();
        var opened = new String[1];
        var changes = new ArrayList<AgentChange>();
        String error = null;
        int remaining = MAX_CALLS;
        int finalStart = 0;
        try {
            for (int turn = 1; ; turn++) {
                boolean toolsAllowed = turn < MAX_TURNS && remaining > 0;
                int before = answer.length();
                finalStart = before;
                var calls = whileWaiting(() -> exchange.next(toolsAllowed, piece -> outsideWaiting(() -> {
                    if (piece.isEmpty()) {
                        listener.working();
                        return;
                    }
                    // What the model said before a tool call and after it are separate paragraphs.
                    String text = before > 0 && answer.length() == before ? "\n\n" + piece : piece;
                    answer.append(text);
                    listener.text(text);
                })));
                if (calls.isEmpty() || !toolsAllowed) break;
                if (calls.size() > remaining) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.outputLimit");
                remaining -= calls.size();
                for (ToolCall call : calls) {
                    throwIfStopped();
                    var result = call(tools, call, listener);
                    // Kept even if the user stops the reply right now: it has happened.
                    boolean done = result.changes().stream().anyMatch(change -> change.state() == AgentChange.State.DONE);
                    if (done) changes.addAll(result.changes());
                    throwIfStopped();
                    if (result.openLink() != null) {
                        opened[0] = result.openLink();
                        listener.open(result.openLink());
                    }
                    if (!done && changes.size() + result.changes().size() > MAX_CHANGES) {
                        result = error("Not prepared: one reply can propose up to " + MAX_CHANGES
                                + " records. Tell the user which ones are left for the next message.");
                    }
                    if (!done) changes.addAll(result.changes());
                    exchange.answer(call, result.content());
                }
            }
        } catch (Stopped stop) {
            if (answer.toString().isBlank() && !acted(changes)) throw failure(HttpStatus.CONFLICT, "agent.error.stopped");
        } catch (RuntimeException e) {
            if (answer.toString().isBlank() && !acted(changes)) throw e;
            if (!(e instanceof AgentHttp.Failure)) log.error("The agent reply failed", e);
            error = AgentHttp.code(e);
        }
        if (opened[0] == null) {
            // A proposal speaks for itself.
            if (answer.toString().isBlank() && changes.isEmpty()) throw failure(HttpStatus.BAD_GATEWAY, "agent.error.reply");
        } else if (!linksTo(answer, opened[0])) {
            // The reply leads back to what it opened, also for a user who was looking elsewhere at that
            // moment. Some models even consider opening the screen the whole answer.
            if (!answer.isEmpty()) answer.append("\n\n");
            // In angle brackets a space or a parenthesis in a prefilled value does not end the address.
            answer.append("[↗](<").append(opened[0]
                    .replace("<", "%3C").replace(">", "%3E").replaceAll("\\R", "%0A")).append(">)");
        }
        return new Reply(answer.toString(), error, List.copyOf(changes), answer.substring(finalStart).strip());
    }

    /** Such a reply has to reach the user, whatever became of its text. */
    private static boolean acted(List<AgentChange> changes) {
        return changes.stream().anyMatch(change -> change.state() == AgentChange.State.DONE);
    }

    private static boolean linksTo(CharSequence markdown, String link) {
        String text = markdown.toString();
        // Bare, an address ends at its first space.
        boolean bare = link.chars().noneMatch(Character::isWhitespace);
        return bare && text.contains("](" + link + ")") || text.contains("](<" + link + ">)");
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
        if (arguments == null) arguments = Map.of(); // the JSON text "null"
        listener.activity(tool.name(), subject(arguments));
        try {
            var result = tool.handler().apply(arguments);
            listener.completed(tool.name());
            return result;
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
        if (arguments.get("changes") instanceof List<?> changes && !changes.isEmpty()
                && changes.getFirst() instanceof Map<?, ?> change && change.get("entity") instanceof String entity) return entity;
        if (arguments.get("links") instanceof List<?> links && !links.isEmpty()) arguments = Map.of("link", String.valueOf(links.getFirst()));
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
