package su.onno.web;

import su.onno.service.AccessService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;
import su.onno.access.CorePermissions;
import su.onno.access.RoleGrants;
import su.onno.access.RoleKey;
import su.onno.annotations.Attribute;
import su.onno.annotations.Catalog;
import su.onno.identity.IdentityLink;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.CatalogObject;
import su.onno.process.HumanTask;
import su.onno.process.JacksonProcessPayloadCodec;
import su.onno.process.JdbcProcessEngine;
import su.onno.process.ProcessActor;
import su.onno.process.ProcessActorId;
import su.onno.process.ProcessDefinition;
import su.onno.process.ProcessDefinitions;
import su.onno.process.ProcessGraph;
import su.onno.process.ProcessStepKey;
import su.onno.process.ProcessStatus;
import su.onno.process.TaskAssignment;
import su.onno.schema.SchemaGenerator;
import su.onno.service.AccessSubjectResolver;
import su.onno.service.CurrentUserResolver;
import su.onno.service.IdentityBinding;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ProcessControllerTest {

    private ProcessController controller;
    private ObjectMapper json;
    private UsernamePasswordAuthenticationToken manager;
    private Jdbi jdbi;
    private MetadataRegistry registry;
    private Approval definition;
    private ProcessDefinitions definitions;
    private JdbcProcessEngine engine;

    @BeforeEach
    void setUp() {
        JdbcDataSource dataSource = new JdbcDataSource();
        dataSource.setURL("jdbc:h2:mem:process-api-" + UUID.randomUUID()
                + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1");
        jdbi = Jdbi.create(dataSource);
        registry = new MetadataRegistry();
        registry.registerCatalog(new MetadataScanner(new DefaultNamingStrategy()).scan(Employee.class));
        new SchemaGenerator(registry).execute(jdbi);
        definition = new Approval();
        definitions = new ProcessDefinitions(List.of(definition));
        json = new ObjectMapper().findAndRegisterModules();
        engine = new JdbcProcessEngine(jdbi, definitions, registry,
                new JacksonProcessPayloadCodec(json), ignored -> { });
        controller = new ProcessController(engine, definitions, json, new AccessService(registry));
        manager = new UsernamePasswordAuthenticationToken(
                "mara", "n/a", List.of(new SimpleGrantedAuthority("ROLE_MANAGER")));
    }

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void fallsBackToSecurityContextWhenPrincipalIsOmitted() {
        controller.start("approval", Map.of("number", "O-49"), manager);
        assertThatThrownBy(() -> controller.inbox(null)).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode().value()).isEqualTo(401));

        SecurityContextHolder.getContext().setAuthentication(manager);
        assertThat(controller.inbox(null)).hasSize(1);
    }

    @Test
    void linkedAuthorCanListReadAndCancelAProcessStartedFromJava() throws Exception {
        UUID employeeId = UUID.randomUUID();
        jdbi.useHandle(h -> h.execute("INSERT INTO catalog_process_employees (_id, _description, email) VALUES (?, ?, ?)",
                employeeId, "Order Author", "author@example.test"));
        var users = new CurrentUserResolver(new IdentityBinding(IdentityLink.of(Employee.class, "email")), registry, jdbi);
        var subjects = new AccessSubjectResolver(new AccessService(registry), users,
                () -> List.of(user -> Map.of("region", "eu")));
        controller = new ProcessController(engine, definitions, json, null, null, subjects);
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        var author = new UsernamePasswordAuthenticationToken("author@example.test", "n/a", List.of());

        var started = engine.start(definition, new Payload("O-47"), ProcessActor.from(subjects.resolve(author)));
        assertThat(started.startedById()).isEqualTo(ProcessActorId.of(employeeId.toString()));
        assertThat(started.startedBy()).isEqualTo("Order Author");
        assertThat(controller.inbox(author)).isEmpty();

        var list = mvc.perform(get("/api/processes").principal(author))
                .andExpect(status().isOk()).andReturn();
        assertThat(json.readTree(list.getResponse().getContentAsString()).path("rows").get(0).path("id").asText())
                .isEqualTo(started.id().toString());
        mvc.perform(get("/api/processes/{instanceId}", started.id()).principal(author))
                .andExpect(status().isOk());
        mvc.perform(get("/api/processes")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/processes/{instanceId}/cancel", started.id()).principal(author)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"Withdrawn\"}"))
                .andExpect(status().isOk());
        assertThat(engine.find(started.id()).orElseThrow().status()).isEqualTo(ProcessStatus.CANCELLED);
    }

    @Test
    void taskAdministrationRequiresAnExplicitGrantRegardlessOfRoleName() {
        controller.start("approval", Map.of("number", "O-48"), manager);
        var adminByName = new UsernamePasswordAuthenticationToken("admin", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        assertThat(controller.inbox(adminByName)).isEmpty();

        var grants = RoleGrants.of(TestRole.class)
                .role(TestRole.SUPERVISOR, r -> r.fromIdp("process-supervisors")
                        .permit(CorePermissions.ADMINISTER_PROCESSES));
        var access = new AccessService(registry, grants);
        var subjects = new AccessSubjectResolver(access, null, () -> List.of(user -> Map.of("region", "eu")));
        var restricted = new ProcessController(engine, definitions, json, null, null, subjects);
        var administrator = new UsernamePasswordAuthenticationToken("supervisor", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_process-supervisors")));
        var anonymous = new AnonymousAuthenticationToken("key", "anonymousUser", administrator.getAuthorities());
        assertThat(restricted.inbox(adminByName)).isEmpty();
        assertThat(restricted.inbox(administrator)).hasSize(1);
        assertThatThrownBy(() -> restricted.inbox(anonymous)).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode().value()).isEqualTo(401));
    }

    @Test
    void missingWorkItemReturns404AndCandidateDenialReturns403OverHttp() throws Exception {
        var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
        var missing = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/api/tasks/" + java.util.UUID.randomUUID() + "/claim").principal(manager))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound())
                .andReturn().getResponse();
        assertThat(json.readTree(missing.getContentAsString()).get("code").asText()).isEqualTo("not_found");
        controller.start("approval", Map.of("number", "O-46"), manager);
        var task = controller.inbox(manager).getFirst();
        var outsider = new UsernamePasswordAuthenticationToken("outsider", "n/a", List.of());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/api/tasks/" + task.id() + "/claim").principal(outsider))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isForbidden());
    }

    @Test
    void startsTypedPayloadAndCompletesAuthenticatedInboxTask() throws Exception {
        var started = controller.start(
                "approval", Map.of("number", "O-42"), manager);

        var task = controller.inbox(manager).getFirst();
        assertThat(task.title()).isEqualTo("Review O-42");

        var claimed = controller.claim(task.id(), manager);
        assertThat(claimed.assignee()).isEqualTo("mara");
        assertThat(json.writeValueAsString(claimed))
                .contains("\"assigneeId\":\"mara\"")
                .doesNotContain("candidateUsers", "candidateRoles");

        var completed = controller.complete(
                task.id(), new ProcessController.CompleteTaskRequest("APPROVE"), manager);
        assertThat(completed.id()).isEqualTo(started.id());
        assertThat(completed.status()).isEqualTo(ProcessStatus.COMPLETED);
        assertThat(controller.inbox(manager)).isEmpty();
    }

    @Test
    void enforcesTypedStartAndInstanceAccessAssignments() {
        var outsider = new UsernamePasswordAuthenticationToken(
                "olivia", "n/a", List.of(new SimpleGrantedAuthority("ROLE_VIEWER")));

        assertThatThrownBy(() ->
                controller.start("approval", Map.of("number", "O-43"), outsider))
                .isInstanceOf(su.onno.error.AccessDeniedException.class);

        var started = controller.start("approval", Map.of("number", "O-44"), manager);
        assertThatThrownBy(() -> controller.get(started.id(), outsider))
                .isInstanceOf(ResponseStatusException.class)
                .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode().value())
                        .isEqualTo(403));
    }

    @Test
    void delegatesAndExposesTaskAudit() {
        var delegate = new UsernamePasswordAuthenticationToken("mina", "n/a", List.of());
        controller.start("approval", Map.of("number", "O-45"), manager);
        var task = controller.claim(controller.inbox(manager).getFirst().id(), manager);

        var delegated = controller.delegate(
                task.id(),
                new ProcessController.DelegateTaskRequest("mina", "Manager is away"),
                manager);

        assertThat(delegated.assignee()).isEqualTo("mina");
        assertThat(controller.inbox(delegate)).extracting(su.onno.process.ProcessWorkItem::id)
                .containsExactly(task.id());
        assertThat(controller.workItemHistory(task.id(), delegate))
                .extracting(su.onno.process.ProcessWorkItemEventSnapshot::type)
                .containsExactly(
                        su.onno.process.WorkItemEventType.CREATED,
                        su.onno.process.WorkItemEventType.CLAIMED,
                        su.onno.process.WorkItemEventType.DELEGATED);
    }

    @Test
    void exposesDefinitionExecutionsAndCancellationAsFirstClassProcessApis() {
        var definition = controller.definitions().getFirst();

        assertThat(definition.key()).isEqualTo("approval");
        assertThat(definition.version()).isEqualTo(1);
        assertThat(definition.graph().startStepKey()).isEqualTo(Step.REVIEW.key());

        var started = controller.start(
                "approval", Map.of("number", "O-46"), manager);

        assertThat(controller.instances(manager))
                .extracting(su.onno.process.ProcessSnapshot::id)
                .containsExactly(started.id());
        assertThat(controller.executions(started.id(), manager))
                .extracting(su.onno.process.ProcessTokenSnapshot::status)
                .containsExactly(su.onno.process.ProcessTokenStatus.WAITING_HUMAN);

        var cancelled = controller.cancel(
                started.id(),
                new ProcessController.CancelProcessRequest("Order withdrawn"),
                manager);

        assertThat(cancelled.status()).isEqualTo(ProcessStatus.CANCELLED);
        assertThat(cancelled.cancelReason()).isEqualTo("Order withdrawn");
        assertThat(controller.history(started.id(), manager))
                .extracting(su.onno.process.ProcessTransitionSnapshot::type)
                .contains(su.onno.process.ProcessTransitionType.CANCELLATION);
        assertThat(controller.inbox(manager)).isEmpty();
    }

    @Test
    void delegationDirectoryErrorsMapToTypedStatusesOverHttp() throws Exception {
        var access = new AccessService(registry);
        var catalogs = new su.onno.service.CatalogQueryService(registry, jdbi);
        var subjects = new AccessSubjectResolver(access, null, List::of);
        var unlinked = new TaskAssigneeDirectory(registry, catalogs, access, new IdentityBinding(null), null, subjects);
        var linked = new TaskAssigneeDirectory(
                registry, catalogs, access, new IdentityBinding(IdentityLink.of(Employee.class, "email")), null, subjects);
        controller.start("approval", Map.of("number", "O-50"), manager);
        var task = controller.inbox(manager).getFirst();

        var unlinkedMvc = MockMvcBuilders.standaloneSetup(
                        new ProcessController(engine, definitions, json, unlinked, null, subjects))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
        var conflict = unlinkedMvc.perform(post("/api/tasks/{id}/delegate", task.id()).principal(manager)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetActorId\":\"" + UUID.randomUUID() + "\",\"reason\":\"Covering\"}"))
                .andExpect(status().isConflict())
                .andReturn().getResponse();
        assertThat(json.readTree(conflict.getContentAsString()).path("code").asText()).isEqualTo("conflict");
        assertThat(json.readTree(conflict.getContentAsString()).path("detail").asText())
                .contains("IdentityLink");

        var linkedMvc = MockMvcBuilders.standaloneSetup(
                        new ProcessController(engine, definitions, json, linked, null, subjects))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
        var badId = linkedMvc.perform(post("/api/tasks/{id}/delegate", task.id()).principal(manager)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetActorId\":\"not-a-uuid\",\"reason\":\"Covering\"}"))
                .andExpect(status().isBadRequest())
                .andReturn().getResponse();
        assertThat(json.readTree(badId.getContentAsString()).path("code").asText()).isEqualTo("invalid_request");
    }

    record Payload(String number) {
    }

    @Catalog(name = "ProcessEmployees")
    static class Employee extends CatalogObject {
        @Attribute
        private String email;
    }

    enum TestRole implements RoleKey { ADMIN, SUPERVISOR }

    enum Outcome { APPROVE, REJECT }

    enum Step implements ProcessStepKey { REVIEW, APPROVED, REJECTED }

    static final class Approval extends ProcessDefinition<Payload, Step> {
        Approval() {
            super("approval", Payload.class);
        }

        @Override
        public TaskAssignment startAssignment(Payload payload) {
            return TaskAssignment.roles("MANAGER");
        }

        @Override
        protected void define(ProcessGraph<Payload, Step> graph) {
            var review = graph.human(Step.REVIEW, new HumanTask<Payload, Outcome>() {
                @Override public Class<Outcome> outcomeType() { return Outcome.class; }
                @Override public String title(Payload payload) { return "Review " + payload.number(); }
                @Override public TaskAssignment assignment(Payload payload) {
                    return TaskAssignment.roles("MANAGER");
                }
            });
            var approved = graph.end(Step.APPROVED);
            var rejected = graph.end(Step.REJECTED);
            graph.start().to(review);
            review.on(Outcome.APPROVE).to(approved);
            review.on(Outcome.REJECT).to(rejected);
        }
    }
}
