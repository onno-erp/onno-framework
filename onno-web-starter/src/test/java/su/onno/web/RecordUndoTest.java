package su.onno.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import su.onno.web.conformance.LeakTestApp;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

/** Undo and redo of the generic writes ({@code X-Onno-Undo}, {@code POST /api/undo}). Relations are in {@code RelationWriteTest}. */
@SpringBootTest(classes = LeakTestApp.class, properties = {
        "spring.datasource.url=jdbc:h2:mem:record_undo;DB_CLOSE_DELAY=-1",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "onno.scan-packages=su.onno.web.conformance.model",
        "onno.ui.locale=en",
        "spring.main.banner-mode=off"
})
class RecordUndoTest {

    private static final String TENANTS = "/api/catalogs/LkTenants";
    private static final String JOBS = "/api/documents/LkBuildJobs";

    @Autowired WebApplicationContext context;

    private final ObjectMapper json = new ObjectMapper();
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void aWriteSaysNothingAboutUndoUnlessAsked() throws Exception {
        assertThat(send("STAFF", HttpMethod.POST, TENANTS, Map.of("description", "Quiet"), false, 200).has("@undo")).isFalse();
    }

    @Test
    void anEditIsUndoneAndRedone() throws Exception {
        String tenant = tenant("North", "first");
        var edited = write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("description", "South", "note", ""));
        assertThat(edited.at("/@undo/records/0/change").asText()).isEqualTo("updated");
        assertThat(edited.at("/@undo/records/0/title").asText()).isEqualTo("South");

        var undone = undo(200, edited);
        assertThat(read(TENANTS, tenant).get("description").asText()).isEqualTo("North");
        assertThat(read(TENANTS, tenant).get("note").asText()).isEqualTo("first");

        undo(200, undone);
        assertThat(read(TENANTS, tenant).get("description").asText()).isEqualTo("South");
        assertThat(read(TENANTS, tenant).path("note").asText("")).isIn("", "null");
    }

    @Test
    void severalEditsAreUndoneOneByOne() throws Exception {
        String tenant = tenant("A", "note");
        var first = write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("description", "B"));
        var second = write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("description", "C"));
        undo(409, first);
        undo(200, second);
        undo(200, first);
        assertThat(read(TENANTS, tenant).get("description").asText()).isEqualTo("A");
    }

    @Test
    void anotherFieldEditedSinceIsKeptAndTheSameFieldRefuses() throws Exception {
        String tenant = tenant("North", "first");
        var edited = write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("description", "South"));
        write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("note", "second"));
        var undone = undo(200, edited);
        assertThat(read(TENANTS, tenant).get("description").asText()).isEqualTo("North");
        assertThat(read(TENANTS, tenant).get("note").asText()).isEqualTo("second");

        write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("description", "East"));
        undo(409, undone);
        assertThat(read(TENANTS, tenant).get("description").asText()).isEqualTo("East");
    }

    @Test
    void aSaveThatChangesNothingHasNoUndo() throws Exception {
        String tenant = tenant("North", "first");
        assertThat(write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("description", "North")).has("@undo")).isFalse();
    }

    @Test
    void aDeleteIsUndoneAndRedone() throws Exception {
        String tenant = tenant("North", "first");
        var undone = undo(200, write(HttpMethod.DELETE, TENANTS + "/" + tenant, null));
        assertThat(read(TENANTS, tenant).get("deletionMark").asBoolean()).isFalse();
        assertThat(undone.at("/@undo/records/0/change").asText()).isEqualTo("restored");
        undo(200, undone);
        assertThat(read(TENANTS, tenant).get("deletionMark").asBoolean()).isTrue();
    }

    @Test
    void aBatchDeleteIsUndoneAsOne() throws Exception {
        String a = tenant("A", "");
        String b = tenant("B", "");
        var deleted = write(HttpMethod.POST, TENANTS + "/batch-delete", Map.of("ids", List.of(a, b)));
        assertThat(deleted.get("ok").asInt()).isEqualTo(2);
        assertThat(deleted.at("/@undo/records")).hasSize(2);
        undo(200, deleted);
        assertThat(read(TENANTS, a).get("deletionMark").asBoolean()).isFalse();
        assertThat(read(TENANTS, b).get("deletionMark").asBoolean()).isFalse();
    }

    @Test
    void aNewRecordIsTakenBackWhileNobodyChangedIt() throws Exception {
        var created = write(HttpMethod.POST, TENANTS, Map.of("description", "New"));
        String id = created.get("id").asText();
        var undone = undo(200, created);
        assertThat(read(TENANTS, id).get("deletionMark").asBoolean()).isTrue();
        var redone = undo(200, undone);
        assertThat(read(TENANTS, id).get("deletionMark").asBoolean()).isFalse();
        write(HttpMethod.PUT, TENANTS + "/" + id, Map.of("note", "mine"));
        undo(409, redone);
    }

    @Test
    void aDocumentCreatedAndPostedIsTakenBackAsOneAndRedone() throws Exception {
        var created = write(HttpMethod.POST, JOBS, Map.of("tenant", tenant("North", ""), "note", "job",
                "lines", List.of(Map.of("minutes", 1.25), Map.of("minutes", 2))));
        String id = created.get("id").asText();
        var posted = write(HttpMethod.POST, JOBS + "/" + id + "/post", null);
        var undone = undo(200, posted, created);
        assertThat(read(JOBS, id).get("posted").asBoolean()).isFalse();
        assertThat(read(JOBS, id).get("deletionMark").asBoolean()).isTrue();
        undo(200, undone);
        assertThat(read(JOBS, id).get("posted").asBoolean()).isTrue();
        assertThat(read(JOBS, id).get("lines")).hasSize(2);
    }

    @Test
    void whatChangesAPostedDocumentHasNoUndo() throws Exception {
        String tenant = tenant("North", "");
        String id = write(HttpMethod.POST, JOBS, Map.of("tenant", tenant, "lines", List.of(Map.of("minutes", 2)))).get("id").asText();
        var posted = write(HttpMethod.POST, JOBS + "/" + id + "/post", null);

        // Its movements stand on the old lines or on the new ones, and nobody kept which.
        var saved = write(HttpMethod.PUT, JOBS + "/" + id, Map.of("lines", List.of(Map.of("minutes", 7))));
        var again = write(HttpMethod.POST, JOBS + "/" + id + "/post", null);
        for (var answer : List.of(saved, again)) {
            assertThat(answer.at("/@undo/records")).hasSize(1);
            assertThat(answer.at("/@undo").has("steps")).isFalse();
        }
        undo(409, posted);
        assertThat(minutes(tenant)).isEqualTo(7);
    }

    @Test
    void anUnpostHasNoUndoSinceItsMovementsMayNotBeWhatTheDocumentSays() throws Exception {
        String tenant = tenant("North", "");
        String id = write(HttpMethod.POST, JOBS, Map.of("tenant", tenant, "lines", List.of(Map.of("minutes", 2)))).get("id").asText();
        write(HttpMethod.POST, JOBS + "/" + id + "/post", null);
        write(HttpMethod.PUT, JOBS + "/" + id, Map.of("lines", List.of(Map.of("minutes", 7))));
        assertThat(minutes(tenant)).isEqualTo(2);
        var unposted = write(HttpMethod.POST, JOBS + "/" + id + "/unpost", null);
        assertThat(unposted.at("/@undo/records/0/change").asText()).isEqualTo("unposted");
        assertThat(unposted.at("/@undo").has("steps")).isFalse();
    }

    @Test
    void takingBackAPostCanBeRedoneWithTheSameMovements() throws Exception {
        String tenant = tenant("North", "");
        String id = write(HttpMethod.POST, JOBS, Map.of("tenant", tenant, "lines", List.of(Map.of("minutes", 2)))).get("id").asText();
        var undone = undo(200, write(HttpMethod.POST, JOBS + "/" + id + "/post", null));
        assertThat(minutes(tenant)).isZero();
        undo(200, undone);
        assertThat(minutes(tenant)).isEqualTo(2);
    }

    @Test
    void stepsGiveNoRightsTheCallerLacks() throws Exception {
        String tenant = tenant("North", "first");
        var edited = write(HttpMethod.PUT, TENANTS + "/" + tenant, Map.of("description", "South"));
        var body = Map.<String, Object>of("steps", List.of(edited.at("/@undo/steps").asText()));
        send("CUSTOMER", HttpMethod.POST, "/api/undo", body, true, 404);
        send("NOBODY", HttpMethod.POST, "/api/undo", body, true, 403);
        assertThat(read(TENANTS, tenant).get("description").asText()).isEqualTo("South");
    }

    @Test
    void malformedStepsAreRefused() throws Exception {
        send("STAFF", HttpMethod.POST, "/api/undo", Map.of("steps", List.of("{")), true, 400);
        send("STAFF", HttpMethod.POST, "/api/undo", Map.of("steps", List.of("[{}]")), true, 400);
        send("STAFF", HttpMethod.POST, "/api/undo", Map.of(), true, 400);
    }

    private double minutes(String tenant) throws Exception {
        double sum = 0;
        for (JsonNode row : send("STAFF", HttpMethod.GET, "/api/registers/LkUsage/balance", null, false, 200).findValue("rows")) {
            if (row.toString().contains(tenant)) sum += row.get("minutes").asDouble();
        }
        return sum;
    }

    private String tenant(String name, String note) throws Exception {
        return write(HttpMethod.POST, TENANTS, Map.of("description", name, "note", note)).get("id").asText();
    }

    private JsonNode read(String path, String id) throws Exception {
        return send("STAFF", HttpMethod.GET, path + "/" + id, null, false, 200);
    }

    private JsonNode write(HttpMethod method, String path, Map<String, Object> body) throws Exception {
        return send("STAFF", method, path, body, true, 200);
    }

    /** Takes back these answers, the latest first. */
    private JsonNode undo(int status, JsonNode... answers) throws Exception {
        return send("STAFF", HttpMethod.POST, "/api/undo",
                Map.of("steps", Arrays.stream(answers).map(a -> a.at("/@undo/steps").asText()).toList()), true, status);
    }

    private JsonNode send(String role, HttpMethod method, String path, Map<String, Object> body, boolean undo, int status) throws Exception {
        var request = request(method, path).principal(UsernamePasswordAuthenticationToken.authenticated(
                role.toLowerCase() + "@undo.test", "n/a", List.of(new SimpleGrantedAuthority("ROLE_" + role))));
        if (undo) request.header("X-Onno-Undo", "true");
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        var response = mvc.perform(request).andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(status);
        return json.readTree(response.getContentAsString().isEmpty() ? "{}" : response.getContentAsString());
    }
}
