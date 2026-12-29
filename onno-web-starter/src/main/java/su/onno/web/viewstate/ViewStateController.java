package su.onno.web.viewstate;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import su.onno.access.AccessSubject;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The signed-in user's saved list presentation (#625): visible columns, their order and widths,
 * keyed by a view key such as {@code documents/orders}.
 *
 * <ul>
 *   <li>{@code GET /api/ui/view-state/{key}} returns {@code {"key": ..., "state": {...} | null}}.</li>
 *   <li>{@code PUT /api/ui/view-state/{key}} replaces the state with the request body.</li>
 *   <li>{@code DELETE /api/ui/view-state/{key}} removes it (the list's "Reset").</li>
 * </ul>
 *
 * <p>The owner is always the authenticated {@link AccessSubject}, never a request value, so a user
 * reads and changes only their own rows. The state is opaque presentation data: the server checks
 * only its envelope (a JSON object with a positive integer {@code version}) and its size; the client
 * merges it with the columns the server already filtered by read access.
 */
@RestController
@RequestMapping("/api/ui/view-state")
public class ViewStateController {

    /** Route-like keys: letters, digits and {@code / _ . : -}, starting with a letter or digit. */
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9][A-Za-z0-9/_.:-]{0," + (ViewStateStore.MAX_KEY_LENGTH - 1) + "}");

    private final ViewStateStore store;
    private final ObjectMapper json;

    public ViewStateController(ViewStateStore store, ObjectMapper json) {
        this.store = store;
        this.json = json;
    }

    @GetMapping("/{*key}")
    public Map<String, Object> get(@PathVariable String key, AccessSubject subject) {
        String owner = owner(subject);
        String viewKey = viewKey(key);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("key", viewKey);
        body.put("state", store.find(owner, viewKey).map(this::readStored).orElse(null));
        return body;
    }

    @PutMapping("/{*key}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void put(@PathVariable String key, @RequestBody String body, AccessSubject subject) {
        String owner = owner(subject);
        String viewKey = viewKey(key);
        store.save(owner, viewKey, normalizedState(body));
    }

    @DeleteMapping("/{*key}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String key, AccessSubject subject) {
        store.delete(owner(subject), viewKey(key));
    }

    private static String owner(AccessSubject subject) {
        if (subject instanceof AccessSubject.User user && user.username() != null && !user.username().isBlank()) {
            return user.username();
        }
        throw new ResponseStatusException(HttpStatus.FORBIDDEN, "View state belongs to a signed-in user");
    }

    /** The validated key: {@code {*key}} captures with a leading slash, which is not part of it. */
    static String viewKey(String captured) {
        String key = captured == null ? "" : captured.startsWith("/") ? captured.substring(1) : captured;
        if (!KEY.matcher(key).matches() || key.contains("//") || key.endsWith("/")
                || ("/" + key + "/").contains("/../") || ("/" + key + "/").contains("/./")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid view key");
        }
        return key;
    }

    /** The state as stored: a compact JSON object with a positive integer {@code version}. */
    private String normalizedState(String body) {
        JsonNode node;
        try {
            node = body == null ? null : json.readTree(body);
        } catch (JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "View state must be JSON");
        }
        if (node == null || !node.isObject()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "View state must be a JSON object");
        }
        JsonNode version = node.get("version");
        if (version == null || !version.canConvertToInt() || !version.isIntegralNumber() || version.intValue() < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "View state needs a positive integer version");
        }
        String normalized = node.toString();
        if (normalized.length() > ViewStateStore.MAX_STATE_LENGTH) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "View state is too large");
        }
        return normalized;
    }

    private JsonNode readStored(String stored) {
        try {
            return json.readTree(stored);
        } catch (JsonProcessingException e) {
            // Unreadable rows are treated as absent: the list falls back to the developer's default.
            return null;
        }
    }
}
