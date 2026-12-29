package su.onno.web.viewstate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import su.onno.access.AccessSubject;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Saved list presentation (#625): one row per user and view key, read and changed only by its
 * owner, with a validated key and a versioned JSON-object envelope.
 */
class ViewStateControllerTest {

    private static final AccessSubject ALICE = AccessSubject.user("alice@fw.test", Set.of("CLERK"));
    private static final AccessSubject BOB = AccessSubject.user("bob@fw.test", Set.of("CLERK"));
    private static final String STATE = "{\"version\":1,\"views\":[{\"id\":\"default\","
            + "\"columns\":[{\"field\":\"total\",\"width\":140},{\"field\":\"note\",\"hidden\":true}]}]}";

    private final ObjectMapper json = new ObjectMapper();
    private Jdbi jdbi;
    private ViewStateController controller;

    @BeforeEach
    void setUp() {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:viewstate" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        jdbi = Jdbi.create(ds);
        controller = new ViewStateController(new ViewStateStore(jdbi), json);
    }

    @Test
    void absentStateReadsAsNull() {
        Map<String, Object> body = controller.get("/documents/orders", ALICE);
        assertThat(body).containsEntry("key", "documents/orders").containsEntry("state", null);
    }

    @Test
    void savedStateRoundTripsAndReplaces() {
        controller.put("/documents/orders", STATE, ALICE);
        assertThat(state(controller.get("/documents/orders", ALICE)).at("/views/0/columns/0/width").asInt())
                .isEqualTo(140);

        controller.put("/documents/orders", "{\"version\":1,\"views\":[]}", ALICE);
        assertThat(state(controller.get("/documents/orders", ALICE)).get("views")).isEmpty();
        assertThat(rows()).isEqualTo(1);
    }

    @Test
    void ownersSeeAndChangeOnlyTheirOwnRows() {
        controller.put("/documents/orders", STATE, ALICE);

        // Bob reads nothing under the same key and his writes and resets never touch Alice's row.
        assertThat(controller.get("/documents/orders", BOB)).containsEntry("state", null);
        controller.put("/documents/orders", "{\"version\":1,\"views\":[]}", BOB);
        controller.delete("/documents/orders", BOB);
        assertThat(state(controller.get("/documents/orders", ALICE)).at("/views/0/columns/0/field").asText())
                .isEqualTo("total");
        assertThat(controller.get("/documents/orders", BOB)).containsEntry("state", null);
    }

    @Test
    void resetRemovesTheRowAndIsIdempotent() {
        controller.put("/catalogs/books", STATE, ALICE);
        controller.delete("/catalogs/books", ALICE);
        controller.delete("/catalogs/books", ALICE);
        assertThat(controller.get("/catalogs/books", ALICE)).containsEntry("state", null);
        assertThat(rows()).isZero();
    }

    @Test
    void keysAreRouteLike() {
        assertThat(ViewStateController.viewKey("/documents/orders")).isEqualTo("documents/orders");
        assertThat(ViewStateController.viewKey("/dashboard.orders:open")).isEqualTo("dashboard.orders:open");
        for (String bad : new String[]{"/", "", "/documents//orders", "/documents/", "/-x", "/a b",
                "/documents/../orders", "/./x", "/x#y", "/" + "k".repeat(ViewStateStore.MAX_KEY_LENGTH + 1)}) {
            assertThatThrownBy(() -> ViewStateController.viewKey(bad))
                    .as(bad)
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
    }

    @Test
    void stateMustBeAVersionedObjectWithinTheSizeLimit() {
        for (String bad : new String[]{"not json", "[]", "\"x\"", "{}", "{\"version\":0}",
                "{\"version\":\"1\"}", "{\"version\":1.5}"}) {
            assertThatThrownBy(() -> controller.put("/documents/orders", bad, ALICE))
                    .as(bad)
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
        String huge = "{\"version\":1,\"pad\":\"" + "x".repeat(ViewStateStore.MAX_STATE_LENGTH) + "\"}";
        assertThatThrownBy(() -> controller.put("/documents/orders", huge, ALICE))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.PAYLOAD_TOO_LARGE));
        assertThat(rows()).isZero();
    }

    @Test
    void onlySignedInUsersOwnState() {
        assertThatThrownBy(() -> controller.get("/documents/orders", AccessSubject.system()))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void unreadableStoredRowFallsBackToNull() {
        jdbi.useHandle(h -> h.execute("INSERT INTO " + ViewStateStore.TABLE
                + " (_owner, _view_key, _state_json, _updated_at) VALUES ('alice@fw.test', 'x', '{broken', CURRENT_TIMESTAMP)"));
        assertThat(controller.get("/x", ALICE)).containsEntry("state", null);
    }

    private static JsonNode state(Map<String, Object> body) {
        return (JsonNode) body.get("state");
    }

    private int rows() {
        return jdbi.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM " + ViewStateStore.TABLE).mapTo(Integer.class).one());
    }
}
