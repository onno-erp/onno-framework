package su.onno.web.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import su.onno.access.AccessSubject;
import su.onno.agent.spi.AgentChange;
import su.onno.agent.spi.AgentPermissions;
import su.onno.agent.spi.AgentPermissions.Level;
import su.onno.agent.spi.AgentTool;
import su.onno.agent.spi.AgentToolContributor;
import su.onno.agent.spi.AgentWorkspace;
import su.onno.service.CatalogCommandService;
import su.onno.service.CatalogQueryService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.web.conformance.LeakTestApp;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** What the tools tell the model. Record policies are covered by {@code RecordPolicyConformanceTest}. */
@SpringBootTest(classes = LeakTestApp.class, properties = {
        "spring.datasource.url=jdbc:h2:mem:workspace_agent;DB_CLOSE_DELAY=-1",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "onno.scan-packages=su.onno.web.conformance.model",
        "onno.ui.locale=en",
        "spring.main.banner-mode=off"
})
@Import(WorkspaceAgentTest.ExtraTools.class)
class WorkspaceAgentTest {
    static class ExtraTools {
        @Bean
        AgentToolContributor staffLookup() {
            return context -> context.subject().hasRole("STAFF") ? List.of(
                    new AgentTool("staff_lookup", "Look up staff", Map.of("type", "object"),
                            args -> AgentTool.Result.of(context.subject().username() + " at " + context.screen().path())))
                    : List.of();
        }
    }

    @Test
    void contributorsSeeTheCurrentCallerAndBackgroundBuiltInsAreReadOnly() {
        assertThat(tool("STAFF", "staff_lookup").handler().apply(Map.of()).content()).isEqualTo("staff@leak.test at /");
        assertThat(workspace.open(user("CUSTOMER"), HOME).tools()).extracting(AgentTool::name)
                .contains("find_records").doesNotContain("staff_lookup");
        assertThat(workspace.lookups(AccessSubject.user("job", java.util.Set.of("STAFF"))))
                .extracting(AgentTool::name).containsExactly("describe_entity", "find_records", "get_record",
                        "summarize_records", "read_balance");
    }
    private static final AgentWorkspace.Screen HOME =
            new AgentWorkspace.Screen("/", List.of(new AgentWorkspace.Page("/ops", "Operations")));

    @Autowired AgentWorkspace workspace;
    @Autowired CatalogCommandService catalogCommands;
    @Autowired CatalogQueryService catalogs;
    @Autowired DocumentCommandService documentCommands;
    @Autowired DocumentQueryService documents;
    @Autowired ObjectMapper json;

    private static String north;
    private static String south;
    private static String job;

    @BeforeEach
    void seed() {
        if (north != null) return;
        AccessSubject system = AccessSubject.system();
        north = id(catalogCommands.create(catalogs.require("LkTenants"),
                Map.of("code", "T-0007", "description", "North", "note", "first"), system));
        south = id(catalogCommands.create(catalogs.require("LkTenants"),
                Map.of("code", "T-0008", "description", "South"), system));
        for (int i = 0; i < 3; i++) {
            job = id(documentCommands.create(documents.require("LkBuildJobs"),
                    Map.of("tenant", north, "note", "job " + i, "lines", List.of(Map.of("minutes", "5"))), system));
        }
        documentCommands.create(documents.require("LkBuildJobs"), Map.of("tenant", south), system);
        documentCommands.post(documents.require("LkBuildJobs"), java.util.UUID.fromString(job), system);
    }

    @Test
    void theMapNamesEntitiesRegistersAndPages() {
        String map = workspace.open(user("STAFF"), HOME).instructions();
        assertThat(map).contains("- documents/lk_build_jobs: ", "- catalogs/lk_tenants: ", "- LkUsage: ",
                "- onno://ops: Operations");
        assertThat(workspace.open(user("CUSTOMER"), HOME).instructions()).contains("catalogs/lk_plans: LkPlans (read only)");
    }

    @Test
    void theMapSaysWhichRecordTheUserLooksAt() {
        var screen = new AgentWorkspace.Screen("/documents/lk_build_jobs/" + job, List.of());
        assertThat(workspace.open(user("STAFF"), screen).instructions())
                .contains("looking at the record onno://documents/lk_build_jobs/" + job);
        assertThat(workspace.open(user("STAFF"), new AgentWorkspace.Screen("/elsewhere/a/b/c", List.of())).instructions())
                .doesNotContain("looking at");
    }

    @Test
    void findsRecordsWithLinksTotalsAndTheMatchingList() {
        var found = call("find_records", Map.of("entity", "documents/lk_build_jobs", "limit", 2,
                "where", Map.of("tenant", north)));
        assertThat(found.get("total").asInt()).isEqualTo(3);
        assertThat(found.get("records")).hasSize(2);
        var first = found.get("records").get(0);
        assertThat(first.get("link").asText()).startsWith("onno://documents/lk_build_jobs/");
        assertThat(first.at("/tenant/title").asText()).isEqualTo("North");
        assertThat(first.at("/tenant/link").asText()).isEqualTo("onno://catalogs/lk_tenants/" + north);
        assertThat(URLDecoder.decode(found.get("listLink").asText(), StandardCharsets.UTF_8))
                .isEqualTo("onno://documents/lk_build_jobs?where={\"tenant\":\"" + north + "\"}");
    }

    @Test
    void theMapSaysWhoTheUserIs() {
        assertThat(workspace.open(user("STAFF"), HOME).instructions()).contains("The user is ");
    }

    @Test
    void aRecordWithTooManyLinesKeepsTheOnesThatFit() {
        var lines = java.util.stream.IntStream.range(0, 60).mapToObj(i -> Map.of("minutes", (Object) "1", "note", "x".repeat(590))).toList();
        var big = id(documentCommands.create(documents.require("LkBuildJobs"), Map.of("tenant", south, "lines", lines), AccessSubject.system()));
        var record = call("get_record", Map.of("link", "onno://documents/lk_build_jobs/" + big));
        assertThat(record.get("lines").size()).isPositive().isLessThan(60);
        assertThat(record.get("linesOmitted").asInt()).isEqualTo(60 - record.get("lines").size());
    }

    @Test
    void aNewFormLinkFillsInTheRecordsName() {
        var draft = catalogs.newDraft(AccessSubject.system(), catalogs.require("LkTenants"), Map.of("description", "East", "note", "n"));
        assertThat(su.onno.service.EntityJsonRepresentation.catalog(catalogs.require("LkTenants"), draft,
                su.onno.service.EntityJsonRepresentation.Mode.LOGICAL)).containsEntry("description", "East").containsEntry("note", "n");
    }

    @Test
    void readsOneRecordWithItsLines() {
        var record = call("get_record", Map.of("link", "onno://documents/lk_build_jobs/" + job));
        assertThat(record.get("lines").get(0).get("minutes").decimalValue()).isEqualByComparingTo("5");
        assertThat(record.get("posted").asBoolean()).isTrue();
    }

    @Test
    void summarizesLargestFirstWithLinks() {
        var result = call("summarize_records", Map.of("entity", "documents/lk_build_jobs", "metric", "count",
                "groupBy", "tenant")).get("result");
        assertThat(result.get(0).get("group").asText()).isEqualTo("North");
        assertThat(result.get(0).get("value").asInt()).isEqualTo(3);
        assertThat(result.get(0).get("link").asText()).isEqualTo("onno://catalogs/lk_tenants/" + north);
        assertThat(result.get(1).get("group").asText()).isEqualTo("South");
    }

    @Test
    void readsBalancesAndDescribesFields() {
        assertThat(call("read_balance", Map.of("register", "LkUsage")).at("/rows/0/minutes").decimalValue())
                .isEqualByComparingTo("5");
        var fields = call("describe_entity", Map.of("entities", List.of("documents/lk_build_jobs")))
                .get("documents/lk_build_jobs");
        assertThat(fields.get("tenant").asText()).contains("reference to catalogs/lk_tenants");
        assertThat(fields.at("/lines/lines/minutes").asText()).contains("number");
    }

    @Test
    void opensOnlyWhatTheUserCouldOpenThemselves() {
        for (String link : List.of("onno://documents/lk_build_jobs/" + job, "onno://catalogs/lk_tenants",
                "onno://catalogs/lk_tenants/new?description=East", "onno://ops")) {
            assertThat(tool("STAFF", "open_in_app").handler().apply(Map.of("link", link)).openLink()).isEqualTo(link);
        }
        for (String link : List.of("onno://delete/documents/lk_build_jobs/" + job, "onno://post/documents/" + job,
                "onno://logout", "https://example.com", "onno://catalogs/lk_tenants/not-an-id",
                "onno://catalogs/lk_tenants/" + job, "onno://secret-page")) {
            assertThatThrownBy(() -> tool("STAFF", "open_in_app").handler().apply(Map.of("link", link)))
                    .as(link).isInstanceOf(RuntimeException.class);
        }
        assertThatThrownBy(() -> tool("CUSTOMER", "open_in_app").handler()
                .apply(Map.of("link", "onno://catalogs/lk_plans/new"))).hasMessageContaining("may not create");
    }

    @Test
    void proposesRecordsAndWritesThemOnlyWhenTheUserApplies() {
        long before = count("catalogs/lk_tenants");
        var proposed = propose("STAFF",
                Map.of("entity", "catalogs/lk_tenants", "values", Map.of("description", "East", "note", "from the table")),
                Map.of("entity", "catalogs/lk_tenants", "link", "onno://catalogs/lk_tenants/" + south, "values", Map.of("note", "moved")));
        assertThat(count("catalogs/lk_tenants")).isEqualTo(before);
        assertThat(proposed.get(0).link()).isNull();
        assertThat(proposed.get(0).fields()).extracting(AgentChange.Field::label).contains("Description").doesNotContain("description");
        assertThat(proposed.get(1).title()).isEqualTo("South");
        assertThat(proposed.get(1).fields().getFirst().value()).isEqualTo("moved");

        var applied = workspace.apply(user("STAFF"), proposed);
        assertThat(count("catalogs/lk_tenants")).isEqualTo(before + 1);
        assertThat(call("get_record", Map.of("link", applied.get(0).link())).get("note").asText()).isEqualTo("from the table");
        assertThat(call("get_record", Map.of("link", applied.get(1).link())).get("note").asText()).isEqualTo("moved");
        // The record has moved on since the proposal: nothing of it is written a second time.
        assertThatThrownBy(() -> workspace.apply(user("STAFF"), proposed)).isInstanceOf(su.onno.error.OnnoException.class)
                .hasMessageContaining("South");
        assertThat(count("catalogs/lk_tenants")).isEqualTo(before + 1);
    }

    @Test
    void findsReferencesByNameAndShowsLines() {
        var proposed = propose("STAFF", Map.of("entity", "documents/lk_build_jobs", "values",
                Map.of("tenant", "nOrTh", "lines", List.of(Map.of("minutes", 7), Map.of("minutes", 8)))));
        var shown = proposed.getFirst().fields().stream().map(AgentChange.Field::value).toList();
        assertThat(shown).contains("North").anySatisfy(value -> assertThat(value.lines()).hasSize(2));
        var record = call("get_record", Map.of("link", workspace.apply(user("STAFF"), proposed).getFirst().link()));
        assertThat(record.at("/tenant/title").asText()).isEqualTo("North");
        assertThat(record.get("lines")).hasSize(2);
        assertThat(record.get("posted").asBoolean()).isFalse();
        documentCommands.delete(documents.require("LkBuildJobs"),
                java.util.UUID.fromString(record.get("link").asText().replaceFirst(".*/", "")), AccessSubject.system());
    }

    @Test
    void refusesTheWholeCallAndNamesEveryProblem() {
        assertThatThrownBy(() -> propose("STAFF",
                Map.of("entity", "catalogs/lk_tenants", "values", Map.of("description", "Fine")),
                Map.of("entity", "catalogs/lk_tenants", "values", Map.of("colour", "red")),
                Map.of("entity", "documents/lk_build_jobs", "values", Map.of("tenant", "Nowhere"))))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("changes[1]: There is no field colour")
                .hasMessageContaining("changes[2]: There is no \"Nowhere\" in catalogs/lk_tenants")
                .hasMessageNotContaining("changes[0]");
        assertThatThrownBy(() -> propose("CUSTOMER", Map.of("entity", "catalogs/lk_plans", "values", Map.of("description", "Free"))))
                .hasMessageContaining("may not change");
        // Someone who proposed as one user cannot have it written as another without the right to.
        var plan = AgentChange.save("catalogs/lk_plans", "Free", null, List.of(), Map.of("description", "Free"));
        assertThatThrownBy(() -> workspace.apply(user("CUSTOMER"), List.of(plan))).isInstanceOf(su.onno.error.OnnoException.class);
    }

    @Test
    void whatWasDoneCanBeTakenBack() {
        String tenant = "onno://catalogs/lk_tenants/" + south;
        String note = String.valueOf(read(tenant).get("note"));
        var changed = workspace.apply(user("STAFF"), propose("STAFF",
                Map.of("entity", "catalogs/lk_tenants", "link", tenant, "values", Map.of("note", "typo")),
                Map.of("entity", "documents/lk_build_jobs", "values", Map.of("tenant", "South", "note", "undo me", "lines", List.of(Map.of("minutes", 3))))));
        String document = changed.get(1).link();
        var lines = workspace.apply(user("STAFF"), propose("STAFF", Map.of("entity", "documents/lk_build_jobs", "link", document,
                "values", Map.of("tenant", "North", "lines", List.of(Map.of("minutes", 8), Map.of("minutes", 9))))));
        var posted = workspace.apply(user("STAFF"), act("post", document));
        assertThat(read(document).get("posted").asBoolean()).isTrue();

        // Posted documents are not deleted, neither when it is proposed nor when it is confirmed.
        assertThatThrownBy(() -> act("delete", document)).hasMessageContaining("unposted first");
        var undo = List.of(posted.getFirst().undo(), lines.getFirst().undo());
        assertThat(workspace.apply(user("STAFF"), undo)).allMatch(change -> change.state() == AgentChange.State.DONE);
        assertThat(read(document).get("posted").asBoolean()).isFalse();
        assertThat(read(document).at("/tenant/title").asText()).isEqualTo("South");
        assertThat(read(document).get("lines")).hasSize(1);
        assertThat(workspace.apply(user("STAFF"), List.of(changed.get(0).undo()))).hasSize(1);
        assertThat(String.valueOf(read(tenant).get("note"))).isEqualTo(note);

        var deleted = workspace.apply(user("STAFF"), act("delete", document));
        assertThat(read(document).get("deleted").asBoolean()).isTrue();
        assertThatThrownBy(() -> act("post", document)).hasMessageContaining("is deleted");
        workspace.apply(user("STAFF"), List.of(deleted.getFirst().undo()));
        assertThat(read(document).has("deleted")).isFalse();
        documentCommands.delete(documents.require("LkBuildJobs"), java.util.UUID.fromString(document.replaceFirst(".*/", "")), AccessSubject.system());
    }

    @Test
    void anUndoLeavesALaterEditAlone() {
        String tenant = "onno://catalogs/lk_tenants/" + south;
        var edit = Map.<String, Object>of("entity", "catalogs/lk_tenants", "link", tenant, "values", Map.of("note", "ours"));
        var done = workspace.apply(user("STAFF"), propose("STAFF", edit));
        catalogCommands.update(catalogs.require("LkTenants"), java.util.UUID.fromString(south), Map.of("note", "theirs"), AccessSubject.system());
        assertThatThrownBy(() -> workspace.apply(user("STAFF"), List.of(done.getFirst().undo()))).hasMessageContaining("South");
        assertThat(read(tenant).get("note").asText()).isEqualTo("theirs");
    }

    @Test
    void oneRefusedPostingDoesNotStopTheOthers() {
        String one = create("one");
        String two = create("two");
        var proposed = act("post", one, two);
        workspace.apply(user("STAFF"), act("delete", one));
        var results = workspace.apply(user("STAFF"), proposed);
        assertThat(results.get(0).state()).isEqualTo(AgentChange.State.PROPOSED);
        assertThat(results.get(0).message()).isNotNull();
        assertThat(results.get(1).state()).isEqualTo(AgentChange.State.DONE);
        // What was undone together with it is reported even though a later part is refused.
        var mixed = workspace.apply(user("STAFF"), List.of(results.get(1).undo(),
                AgentChange.of(AgentChange.Action.DELETE, "documents/lk_build_jobs", "", one, Map.of("version", -1))));
        assertThat(mixed.get(0).state()).isEqualTo(AgentChange.State.DONE);
        assertThat(mixed.get(1).message()).contains("changed in the meantime");
        workspace.apply(user("STAFF"), act("delete", two));
    }

    @Test
    void runsCommandsThatAreAvailable() {
        String tenant = "onno://catalogs/lk_tenants/" + north;
        assertThat(call("describe_entity", Map.of("entities", List.of("catalogs/lk_tenants")))
                .at("/catalogs~1lk_tenants/(commands)/touch/title").asText()).isEqualTo("Touch");
        var arguments = new java.util.HashMap<String, Object>(Map.of("action", "command", "command", "touch", "links", List.of(tenant)));
        int before = su.onno.web.conformance.LeakTestApp.TOUCHES.get();
        var proposed = tool("STAFF", "propose_actions").handler().apply(arguments).changes();
        assertThat(proposed.getFirst().label()).isEqualTo("Touch");
        assertThat(su.onno.web.conformance.LeakTestApp.TOUCHES.get()).isEqualTo(before);
        var done = workspace.apply(user("STAFF"), proposed).getFirst();
        assertThat(done.undoable()).isFalse();
        assertThat(su.onno.web.conformance.LeakTestApp.TOUCHES.get()).isEqualTo(before + 1);

        arguments.put("inputs", Map.of("nope", 1));
        assertThatThrownBy(() -> tool("STAFF", "propose_actions").handler().apply(arguments)).hasMessageContaining("no input [nope]");
        arguments.put("command", "explode");
        assertThatThrownBy(() -> tool("STAFF", "propose_actions").handler().apply(arguments)).hasMessageContaining("no command explode");
    }

    @Test
    void theUserDecidesWhatHappensWithoutAsking() {
        var automatic = new AgentPermissions(Level.AUTOMATIC, Level.OFF, Level.ASK, Level.OFF);
        var session = workspace.open(user("STAFF"), HOME, automatic);
        assertThat(session.instructions()).contains("The call does it at once").contains("You cannot post, unpost, run commands");
        var actions = session.tools().stream().filter(t -> t.name().equals("propose_actions")).findFirst().orElseThrow();
        assertThat(((Map<?, ?>) ((Map<?, ?>) actions.parameters().get("properties")).get("action")).get("enum")).isEqualTo(List.of("delete", "restore"));

        var saved = session.tools().stream().filter(t -> t.name().equals("propose_changes")).findFirst().orElseThrow().handler()
                .apply(Map.of("changes", List.of(Map.of("entity", "catalogs/lk_tenants", "values", Map.of("description", "At once")))));
        var change = saved.changes().getFirst();
        assertThat(change.state()).isEqualTo(AgentChange.State.DONE);
        assertThat(saved.content()).contains("\"done\"").contains(change.link());
        assertThat(read(change.link()).get("title").asText()).isEqualTo("At once");
        var delete = actions.handler().apply(Map.of("action", "delete", "links", List.of(change.link())));
        assertThat(delete.changes().getFirst().state()).isEqualTo(AgentChange.State.PROPOSED);
        workspace.apply(user("STAFF"), delete.changes());

        var off = workspace.open(user("STAFF"), HOME, new AgentPermissions(Level.OFF, Level.OFF, Level.OFF, Level.OFF));
        assertThat(off.tools()).noneMatch(t -> t.name().startsWith("propose"));
    }

    private String create(String note) {
        return "onno://documents/lk_build_jobs/" + id(documentCommands.create(documents.require("LkBuildJobs"),
                Map.of("tenant", south, "note", note), AccessSubject.system()));
    }

    private JsonNode read(String link) {
        return call("get_record", Map.of("link", link));
    }

    private List<AgentChange> act(String action, String... links) {
        return tool("STAFF", "propose_actions").handler().apply(Map.of("action", action, "links", List.of(links))).changes();
    }

    @SafeVarargs
    private List<AgentChange> propose(String role, Map<String, Object>... changes) {
        return tool(role, "propose_changes").handler().apply(Map.of("changes", List.of(changes))).changes();
    }

    private long count(String entity) {
        return call("find_records", Map.of("entity", entity, "limit", 1)).get("total").asLong();
    }

    private JsonNode call(String name, Map<String, Object> arguments) {
        try {
            return json.readTree(tool("STAFF", name).handler().apply(arguments).content());
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new AssertionError(e);
        }
    }

    private AgentTool tool(String role, String name) {
        return workspace.open(user(role), HOME).tools().stream().filter(t -> t.name().equals(name)).findFirst().orElseThrow();
    }

    private static Principal user(String role) {
        return UsernamePasswordAuthenticationToken.authenticated(role.toLowerCase() + "@leak.test", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_" + role)));
    }

    private static String id(Map<String, Object> created) {
        Object id = created.get("id");
        return String.valueOf(id != null ? id : created.get("_id"));
    }
}
