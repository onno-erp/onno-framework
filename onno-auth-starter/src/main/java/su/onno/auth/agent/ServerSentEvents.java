package su.onno.auth.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.function.Predicate;

/** Reads the JSON events of a provider's stream. */
final class ServerSentEvents {
    private static final ObjectMapper JSON = new ObjectMapper();

    private ServerSentEvents() {}

    /**
     * Hands over each event until {@code last} accepts one or the stream ends, then closes the stream:
     * whatever the provider still had to say is not waited for.
     *
     * @return whether an event was accepted as the last one
     */
    static boolean read(InputStream stream, Predicate<JsonNode> last) throws IOException {
        var data = new StringBuilder();
        try (var lines = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            for (String line; (line = lines.readLine()) != null; ) {
                if (line.startsWith("data:")) {
                    if (!data.isEmpty()) data.append('\n');
                    data.append(line.substring(5).stripLeading());
                }
                if (!line.isEmpty() || data.isEmpty()) continue;
                if ("[DONE]".contentEquals(data)) return false;
                JsonNode event = JSON.readTree(data.toString());
                data.setLength(0);
                if (last.test(event)) return true;
            }
        }
        return false;
    }
}
