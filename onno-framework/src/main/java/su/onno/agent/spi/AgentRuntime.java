package su.onno.agent.spi;

import su.onno.access.AccessSubject;

import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * One independent model run, callable from a worker with no browser, session or conversation.
 * The application owns scheduling, retries and any commands it chooses to run after reviewing the
 * result. Call outside a business transaction.
 */
@FunctionalInterface
public interface AgentRuntime {
    /** Runs synchronously. An incomplete reply fails the run. */
    Result run(Request request);

    /**
     * @param name stable name of the automation
     * @param subject explicitly scoped service identity, resolved by the application for this run
     * @param instructions trusted instructions supplied by application code
     * @param input the work item, treated as untrusted data
     * @param tools exact names of allowed lookups. Empty runs without tools. Missing tools fail closed.
     */
    record Request(String name, AccessSubject.User subject, String instructions, String input, Set<String> tools) {
        public Request {
            if (name == null || !name.matches("[a-zA-Z0-9_.-]{1,80}")) {
                throw new IllegalArgumentException("Supply an automation name of 1–80 letters, digits, dots, underscores or hyphens");
            }
            if (subject == null || !subject.signedIn()) throw new IllegalArgumentException("Supply a named agent identity");
            if (instructions == null || instructions.isBlank() || instructions.length() > 8000
                    || input == null || input.isBlank() || input.length() > 8000) {
                throw new IllegalArgumentException("Supply instructions and input of 1–8000 characters each");
            }
            tools = Set.copyOf(tools);
        }
    }

    /** The final reply and the ordered names of successful lookups, without arguments or results. */
    record Result(UUID id, String text, List<String> calls) {
        public Result {
            calls = List.copyOf(calls);
        }
    }
}
