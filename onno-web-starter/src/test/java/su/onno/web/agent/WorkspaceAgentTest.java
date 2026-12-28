package su.onno.web.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import su.onno.access.AccessSubject;
import su.onno.agent.spi.AgentTool;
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
class WorkspaceAgentTest {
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
