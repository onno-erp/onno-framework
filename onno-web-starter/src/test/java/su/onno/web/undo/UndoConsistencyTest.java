package su.onno.web.undo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterEach;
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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import su.onno.access.AccessSubject;
import su.onno.metadata.MetadataRegistry;
import su.onno.service.CatalogCommandService;
import su.onno.validation.ValidationException;
import su.onno.web.undo.model.UdCustomer;
import su.onno.web.undo.model.UdOrder;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

/** Undo next to other people's changes, and with values its caller may not write or see. */
@SpringBootTest(classes = UndoTestApp.class, properties = {
        "spring.datasource.url=jdbc:h2:mem:undo_consistency;DB_CLOSE_DELAY=-1",
        "spring.datasource.username=sa",
        "onno.scan-packages=su.onno.web.undo.model",
        "onno.security.secret-key=test",
        "onno.ui.locale=en",
        "spring.main.banner-mode=off"
})
class UndoConsistencyTest {

    private static final String ORDERS = "/api/documents/UdOrders";

    @Autowired WebApplicationContext context;
    @Autowired Jdbi jdbi;
    @Autowired MetadataRegistry registry;
    @Autowired CatalogCommandService catalogs;
    @Autowired PlatformTransactionManager transactions;

    private final ObjectMapper json = new ObjectMapper();
    private MockMvc mvc;
    private String table;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        table = registry.getDocumentDescriptor(UdOrder.class).tableName();
    }

    @AfterEach
    void noHooks() {
        UdOrder.afterWrite = UdOrder.beforeDelete = UdOrder.beforeUnpost = UndoTestApp.changed = null;
    }

    // ---- rights come before any comparison

    @Test
    void aGuessedValueTellsNothingToSomeoneWhoMayNotWrite() {
        String id = order(Map.of("note", "secret plan"));
        for (String guess : List.of("secret plan", "wrong")) {
            for (String action : List.of("SAVE", "DELETE", "RESTORE", "POST", "UNPOST")) {
                assertThat(undo("READER", forged(action, id, Map.of("note", guess))).status).as(action + guess).isEqualTo(403);
            }
        }
        for (String action : List.of("POST", "UNPOST")) {
            assertThat(undo("CLERK", forged(action, id, Map.of("note", "secret plan"))).status).as(action).isEqualTo(403);
        }
    }

    @Test
    void stepsOfAnotherShapeAreABadRequest() {
        String id = order(Map.of());
        for (String steps : List.of("null", "[]", "[null]", "{}", "[{\"action\":\"POST\"}]",
                forged("SAVE", id, Collections.singletonMap("lines", List.of(1))),
                forged("SAVE", id, Collections.singletonMap("lines", 1)),
                forged("POST", id, Map.of()).replace("\"document\":true", "\"document\":false"))) {
            assertThat(undo("STAFF", steps).status).as(steps).isEqualTo(400);
        }
    }

    // ---- other people's changes

    @Test
    void whatSomeoneElseSavedMeanwhileIsNotPartOfMyUndo() {
        String id = order(Map.of("note", "a", "city", "Oslo"));
        UndoTestApp.changed = () -> elsewhere(() -> save(id, Map.of("city", "Rome")));
        Answer mine = save(id, Map.of("note", "b"));
        assertThat(undo("STAFF", mine).status).isEqualTo(200);
        assertThat(read(id).get("note").asText()).isEqualTo("a");
        assertThat(read(id).get("city").asText()).isEqualTo("Rome");
    }

    @Test
    void aRecordSomeoneIsStillSavingRefusesRightAway() {
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "new"));
        String id = created.id();
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            jdbi.useHandle(h -> h.execute("UPDATE " + table + " SET approval = 'yes', _version = _version + 1 WHERE _id = ?", UUID.fromString(id)));
            // While they hold the row: waiting for it with other rows locked is how two of these block each other.
            assertThat(CompletableFuture.supplyAsync(() -> undo("STAFF", created)).orTimeout(5, TimeUnit.SECONDS).join().code())
                    .isEqualTo("undo_busy");
        });
        assertThat(undo("STAFF", created).code()).isEqualTo("undo_stale");
        assertThat(read(id).get("deletionMark").asBoolean()).isFalse();
    }

    @Test
    void anUndoOfSeveralRecordsNeverWaitsForOneWhileHoldingAnother() {
        String a = order(Map.of("note", "a"));
        String b = order(Map.of("note", "b"));
        Answer first = save(a, Map.of("note", "a2"));
        Answer second = save(b, Map.of("note", "b2"));
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            jdbi.useHandle(h -> h.execute("UPDATE " + table + " SET city = 'x' WHERE _id = ?", UUID.fromString(a)));
            assertThat(CompletableFuture.supplyAsync(() -> undo("STAFF", first, second)).orTimeout(5, TimeUnit.SECONDS).join().code())
                    .isEqualTo("undo_busy");
            assertThat(CompletableFuture.supplyAsync(() -> undo("STAFF", second, first)).orTimeout(5, TimeUnit.SECONDS).join().code())
                    .isEqualTo("undo_busy");
            // Nothing of the undo is left holding the other row.
            jdbi.useHandle(h -> h.execute("UPDATE " + table + " SET city = 'x' WHERE _id = ?", UUID.fromString(b)));
        });
        assertThat(undo("STAFF", second, first).status).isEqualTo(200);
        assertThat(read(a).get("note").asText()).isEqualTo("a");
        assertThat(read(b).get("note").asText()).isEqualTo("b");
    }

    @Test
    void aProtectedFieldChangedSinceKeepsTheRecord() {
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "new"));
        trusted(created.id(), "approval = 'yes'");
        assertThat(undo("STAFF", created).code()).isEqualTo("undo_stale");
        assertThat(read(created.id()).get("deletionMark").asBoolean()).isFalse();
    }

    @Test
    void aSecretThatMayHaveChangedKeepsTheRecord() {
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "new", "token", "t1"));
        save(created.id(), Map.of("token", "t2"));
        assertThat(undo("STAFF", created).code()).isEqualTo("undo_stale");
    }

    @Test
    void postingIsTakenBackOnlyWhileTheDocumentIsAsItWasPosted() {
        String id = order(Map.of("note", "a"));
        Answer posted = post(id);
        save(id, Map.of("note", "theirs"));
        post(id);
        assertThat(undo("STAFF", posted).code()).isEqualTo("undo_stale");
        assertThat(read(id).get("posted").asBoolean()).isTrue();
    }

    @Test
    void aChangeToAPostedDocumentHasNoUndo() {
        String id = order(Map.of("note", "a"));
        Answer posted = post(id);
        Answer edited = save(id, Map.of("note", "b"));
        Answer again = post(id);
        Answer editedAgain = save(id, Map.of("note", "c"));
        for (Answer answer : List.of(edited, again, editedAgain)) assertIrreversible(answer);
        // The post itself neither: its movements were replaced since.
        assertThat(undo("STAFF", posted).code()).isEqualTo("undo_stale");
        assertThat(read(id).get("posted").asBoolean()).isTrue();
        assertThat(read(id).get("note").asText()).isEqualTo("c");
    }

    @Test
    void aSaveThatLandsWhileUnpostingWins() {
        String id = order(Map.of("note", "a"));
        Answer posted = post(id);
        UdOrder.beforeUnpost = () -> elsewhere(() -> save(id, Map.of("note", "theirs")));
        assertThat(undo("STAFF", posted).status).isEqualTo(409);
        assertThat(read(id).get("posted").asBoolean()).isTrue();
        assertThat(read(id).get("note").asText()).isEqualTo("theirs");
    }

    @Test
    void aDeletedRecordChangedSinceIsNotRestored() {
        String id = order(Map.of("note", "a"));
        Answer deleted = send("STAFF", HttpMethod.DELETE, ORDERS + "/" + id, null);
        trusted(id, "note = 'theirs'");
        assertThat(undo("STAFF", deleted).code()).isEqualTo("undo_stale");
        assertThat(read(id).get("deletionMark").asBoolean()).isTrue();
    }

    // ---- several steps

    @Test
    void aLaterStepThatCannotApplyLeavesThePostingAlone() {
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "a"));
        String id = created.id();
        save(id, Map.of("note", "theirs"));
        Answer posted = post(id);
        assertThat(undo("STAFF", posted, created).code()).isEqualTo("undo_stale");
        assertThat(read(id).get("posted").asBoolean()).isTrue();
    }

    @Test
    void aCreateAndPostWithASecretIsTakenBackAndRedone() {
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "a", "token", "t1"));
        Answer posted = post(created.id());
        Answer undone = undo("STAFF", posted, created);
        assertThat(undone.status).isEqualTo(200);
        assertThat(read(created.id()).get("deletionMark").asBoolean()).isTrue();
        assertThat(undo("STAFF", undone).status).isEqualTo(200);
        assertThat(read(created.id()).get("posted").asBoolean()).isTrue();
    }

    @Test
    void severalSavesOfOneRecordAreTakenBackTogether() {
        String id = order(Map.of("note", "a", "city", "Oslo"));
        Answer first = save(id, Map.of("note", "b"));
        Answer second = save(id, Map.of("note", "c", "city", "Rome"));
        assertThat(undo("STAFF", second, first).status).isEqualTo(200);
        assertThat(read(id).get("note").asText()).isEqualTo("a");
        assertThat(read(id).get("city").asText()).isEqualTo("Oslo");
    }

    @Test
    void aSaveTogetherWithAPostThatCannotBeTakenBackStays() {
        String id = order(Map.of("note", "a"));
        send("POSTER", HttpMethod.PUT, ORDERS + "/" + id, Map.of("note", "b"));
        assertIrreversible(send("POSTER", HttpMethod.POST, ORDERS + "/" + id + "/post", null));
    }

    @Test
    void aPostingThatTookTheRecordOutOfSightIsDoneNotFailed() {
        String id = order(Map.of("note", "a", "city", "Oslo"));
        Answer posted = send("LOCAL", HttpMethod.POST, ORDERS + "/" + id + "/post", null);
        assertThat(posted.steps()).isNotEmpty();
        UndoTestApp.changed = () -> trusted(id, "city = 'Rome'");
        Answer undone = undo("LOCAL", posted);
        assertThat(undone.status).as(undone.body.toString()).isEqualTo(200);
        assertIrreversible(undone);
        assertThat(read(id).get("posted").asBoolean()).isFalse();
    }

    @Test
    void anUndoThatStopsHalfwaySaysSoAndHowToTakeThatBack() {
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "a"));
        Answer posted = post(created.id());
        UdOrder.beforeDelete = () -> { throw new ValidationException("Not today"); };
        Answer partial = undo("STAFF", posted, created);
        assertThat(partial.status).isEqualTo(409);
        assertThat(partial.code()).isEqualTo("undo_partial");
        assertThat(partial.body.get("detail").asText()).isEqualTo("Not today");
        assertThat(partial.body.at("/@undo/records")).hasSize(1);
        assertThat(read(created.id()).get("posted").asBoolean()).isFalse();
        assertThat(undo("STAFF", partial).status).isEqualTo(200);
        assertThat(read(created.id()).get("posted").asBoolean()).isTrue();
    }

    @Test
    void whatAFailedGroupReportedIsNotOffered() {
        String a = order(Map.of("note", "a"));
        String b = order(Map.of("note", "b"));
        Answer first = save(a, Map.of("note", "a2"));
        Answer second = save(b, Map.of("note", "b2"));
        UdOrder.afterWrite = () -> UdOrder.afterWrite = () -> { throw new ValidationException("Not today"); };
        assertThat(undo("STAFF", second, first).status).isEqualTo(400);
        assertThat(read(a).get("note").asText()).isEqualTo("a2");
        assertThat(read(b).get("note").asText()).isEqualTo("b2");
    }

    // ---- values the caller may not write or see

    @Test
    void aRemovedLineComesBackOnlyWithItsProtectedValues() {
        String id = order(Map.of("lines", List.of(Map.of("quantity", 1), Map.of("quantity", 2))));
        Answer computed = save(id, Map.of("lines", List.of()));
        assertThat(undo("STAFF", computed).status).isEqualTo(200);
        assertThat(read(id).get("lines")).extracting(line -> line.get("cost").asInt()).containsExactly(2, 4);

        String lines = registry.getDocumentDescriptor(UdOrder.class).tabularSections().getFirst().tableName();
        jdbi.useHandle(h -> h.execute("UPDATE " + lines + " SET cost = 99 WHERE quantity = 2"));
        Answer removed = save(id, Map.of("lines", List.of()));
        assertThat(undo("STAFF", removed).code()).isEqualTo("undo_protected");
        assertThat(read(id).get("lines")).isEmpty();
    }

    @Test
    void aReplacedLineKeepsNoneOfItsProtectedValuesEither() {
        String id = order(Map.of("lines", List.of(Map.of("quantity", 1))));
        String lines = registry.getDocumentDescriptor(UdOrder.class).tabularSections().getFirst().tableName();
        jdbi.useHandle(h -> h.execute("UPDATE " + lines + " SET cost = 99 WHERE _parent_id = ?", UUID.fromString(id)));
        // Another line, though their number is the same.
        var line = new java.util.HashMap<String, Object>(Map.of("quantity", 5));
        line.put("id", null);
        Answer replaced = save(id, Map.of("lines", List.of(line)));
        assertThat(replaced.steps()).as(replaced.body.toString()).isNotEmpty();
        assertThat(undo("STAFF", replaced).code()).isEqualTo("undo_protected");
        assertThat(read(id).at("/lines/0/quantity").asInt()).isEqualTo(5);
        assertThat(read(id).at("/lines/0/cost").asInt()).isEqualTo(10);
    }

    @Test
    void aLineReplacedByOneThatDiffersOnlyInProtectedValuesIsAChange() {
        for (boolean withNote : List.of(true, false)) {
            String id = order(Map.of("note", "a", "lines", List.of(Map.of("quantity", 2))));
            String lines = registry.getDocumentDescriptor(UdOrder.class).tabularSections().getFirst().tableName();
            jdbi.useHandle(h -> h.execute("UPDATE " + lines + " SET cost = 99 WHERE _parent_id = ?", UUID.fromString(id)));
            var line = new java.util.HashMap<String, Object>(Map.of("quantity", 2));
            line.put("id", null);
            var body = new java.util.HashMap<String, Object>(Map.of("lines", List.of(line)));
            if (withNote) body.put("note", "b");
            Answer replaced = save(id, body);
            assertThat(read(id).at("/lines/0/cost").asInt()).isEqualTo(4);
            assertThat(replaced.body.has("@undo")).as("note " + withNote).isTrue();
            assertThat(undo("STAFF", replaced).code()).isEqualTo("undo_protected");
            assertThat(read(id).get("note").asText()).isEqualTo(withNote ? "b" : "a");
        }
    }

    @Test
    void aPostingThatHidTheRecordStillSaysItCannotBeTakenBack() {
        for (String action : List.of("post", "unpost")) {
            String id = order(Map.of("note", "secret plan", "city", "Oslo"));
            if (action.equals("unpost")) post(id);
            UndoTestApp.changed = () -> trusted(id, "city = 'Rome'");
            Answer answer = send("LOCAL", HttpMethod.POST, ORDERS + "/" + id + "/" + action, null);
            assertThat(answer.status).as(answer.body.toString()).isEqualTo(200);
            assertIrreversible(answer);
            assertThat(answer.body.toString()).doesNotContain("secret plan", id);
            assertThat(read(id).get("posted").asBoolean()).isEqualTo(action.equals("post"));
        }
    }

    @Test
    void aProtectedLineValueChangedSinceKeepsTheLines() {
        String id = order(Map.of("lines", List.of(Map.of("quantity", 1))));
        String line = read(id).at("/lines/0/id").asText();
        Answer edited = save(id, Map.of("lines", List.of(Map.of("id", line, "quantity", 5))));
        String lines = registry.getDocumentDescriptor(UdOrder.class).tabularSections().getFirst().tableName();
        jdbi.useHandle(h -> h.execute("UPDATE " + lines + " SET cost = 77 WHERE _parent_id = ?", UUID.fromString(id)));
        trusted(id, "approval = 'yes'");
        assertThat(undo("STAFF", edited).code()).isEqualTo("undo_stale");
        assertThat(read(id).at("/lines/0/quantity").asInt()).isEqualTo(5);
    }

    @Test
    void aChangedSecretHasNoUndo() {
        String id = order(Map.of("note", "a"));
        assertIrreversible(save(id, Map.of("token", "t")));
        assertIrreversible(save(id, Map.of("cards", List.of(Map.of("label", "x", "pin", "1234")))));
        assertThat(save(id, Map.of("note", "b")).steps()).isNotEmpty();
    }

    @Test
    void whoMayWriteButNotReadLearnsNothingFromUndo() {
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "secret plan"));
        String id = created.id();
        for (String guess : List.of("secret plan", "wrong")) {
            for (String action : List.of("SAVE", "DELETE", "RESTORE", "POST", "UNPOST")) {
                assertThat(undo("BLIND", forged(action, id, Map.of("note", guess))).status).as(action + guess).isEqualTo(403);
            }
        }
        Answer deleted = send("BLIND", HttpMethod.DELETE, ORDERS + "/" + id, null);
        assertThat(deleted.status).as(deleted.body.toString()).isEqualTo(200);
        assertThat(deleted.body.toString()).doesNotContain("secret plan");
        assertIrreversible(deleted);
        assertThat(read(id).get("deletionMark").asBoolean()).isTrue();
    }

    @Test
    void aWithheldReferenceIsNotTakenForAnEmptyOne() {
        String shown = customer("shown");
        String id = order(Map.of("customer", shown));
        Answer cleared = save(id, Collections.singletonMap("customer", null));
        assertThat(cleared.body.has("@undo")).isTrue();
        String hidden = customer("hidden");
        trusted(id, "customer = '" + hidden + "'");
        assertThat(read(id).get("customer").isNull()).isTrue();
        assertThat(undo("STAFF", cleared).code()).isEqualTo("undo_stale");
    }

    // ---- what hooks do

    @Test
    void whatHooksAndListenersWriteIsNotTheCallersToUndo() {
        Runnable system = () -> catalogs.create(registry.getCatalogDescriptor(UdCustomer.class),
                new java.util.HashMap<>(Map.of("description", "by the system")), AccessSubject.system());
        UdOrder.afterWrite = system;
        UndoTestApp.changed = system;
        Answer created = send("STAFF", HttpMethod.POST, ORDERS, Map.of("note", "a"));
        assertThat(created.body.at("/@undo/records")).hasSize(1);
        assertThat(created.body.at("/@undo/steps").asText()).doesNotContain("UdCustomers");
    }

    // ---- helpers

    /** The answer says that there was a change, and that nothing takes it back. */
    private static void assertIrreversible(Answer answer) {
        assertThat(answer.body.has("@undo")).as(answer.body.toString()).isTrue();
        assertThat(answer.body.get("@undo").has("steps")).as(answer.body.toString()).isFalse();
    }

    record Answer(int status, JsonNode body) {
        String id() { return body.get("id").asText(); }
        String code() { return body.path("code").asText("status " + status + ": " + body); }
        String steps() { return body.at("/@undo/steps").asText(); }
    }

    private String forged(String action, String id, Map<String, Object> values) {
        ObjectNode step = json.createObjectNode().put("action", action).put("document", true)
                .put("entity", "UdOrders").put("id", id).put("title", "");
        step.set("from", json.valueToTree(values));
        step.set("to", json.valueToTree(values));
        return json.createArrayNode().add(step).toString();
    }

    private String order(Map<String, Object> body) {
        return send("STAFF", HttpMethod.POST, ORDERS, body).id();
    }

    private String customer(String description) {
        return String.valueOf(catalogs.create(registry.getCatalogDescriptor(UdCustomer.class),
                new java.util.HashMap<>(Map.of("description", description)), AccessSubject.system()).get("_id"));
    }

    private Answer save(String id, Map<String, Object> body) {
        return send("STAFF", HttpMethod.PUT, ORDERS + "/" + id, body);
    }

    private Answer post(String id) {
        return send("STAFF", HttpMethod.POST, ORDERS + "/" + id + "/post", null);
    }

    private JsonNode read(String id) {
        return send("STAFF", HttpMethod.GET, ORDERS + "/" + id, null).body;
    }

    /** A change by trusted code, with the new version every save gives. */
    private void trusted(String id, String set) {
        jdbi.useHandle(h -> h.execute("UPDATE " + table + " SET " + set + ", _version = _version + 1 WHERE _id = ?", UUID.fromString(id)));
    }

    /** Another request, finished before this thread goes on. */
    private static void elsewhere(java.util.function.Supplier<Answer> work) {
        assertThat(CompletableFuture.supplyAsync(work).orTimeout(20, TimeUnit.SECONDS).join().status).isEqualTo(200);
    }

    private Answer undo(String role, Answer... answers) {
        return undo(role, Arrays.stream(answers).map(Answer::steps).toArray(String[]::new));
    }

    private Answer undo(String role, String... steps) {
        return send(role, HttpMethod.POST, "/api/undo", Map.of("steps", List.of(steps)));
    }

    private Answer send(String role, HttpMethod method, String path, Map<String, Object> body) {
        try {
            var request = request(method, path).header("X-Onno-Undo", "true")
                    .principal(UsernamePasswordAuthenticationToken.authenticated(
                            role.toLowerCase() + "@undo.test", "n/a", List.of(new SimpleGrantedAuthority("ROLE_" + role))));
            if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
            var response = mvc.perform(request).andReturn().getResponse();
            String text = response.getContentAsString();
            return new Answer(response.getStatus(), json.readTree(text.isEmpty() ? "{}" : text));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
