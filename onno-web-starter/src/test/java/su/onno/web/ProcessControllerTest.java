package su.onno.web;

import su.onno.service.AccessService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.web.server.ResponseStatusException;
import su.onno.metadata.MetadataRegistry;
import su.onno.process.HumanTask;
import su.onno.process.JacksonProcessPayloadCodec;
import su.onno.process.JdbcProcessEngine;
import su.onno.process.ProcessDefinition;
import su.onno.process.ProcessDefinitions;
import su.onno.process.ProcessGraph;
import su.onno.process.ProcessStepKey;
import su.onno.process.ProcessStatus;
import su.onno.process.TaskAssignment;
import su.onno.schema.SchemaGenerator;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ProcessControllerTest {

    private ProcessController controller;
    private ObjectMapper json;
    private UsernamePasswordAuthenticationToken manager;

    @BeforeEach
    void setUp() {
        JdbcDataSource dataSource = new JdbcDataSource();
        dataSource.setURL("jdbc:h2:mem:process-api-" + java.util.UUID.randomUUID()
                + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1");
        Jdbi jdbi = Jdbi.create(dataSource);
        new SchemaGenerator(new MetadataRegistry()).execute(jdbi);
        Approval definition = new Approval();
        ProcessDefinitions definitions = new ProcessDefinitions(List.of(definition));
        json = new ObjectMapper().findAndRegisterModules();
        controller = new ProcessController(
                new JdbcProcessEngine(
                        jdbi, definitions, new MetadataRegistry(),
                        new JacksonProcessPayloadCodec(json), ignored -> { }),
                definitions,
                json,
                new AccessService(new MetadataRegistry()));
        manager = new UsernamePasswordAuthenticationToken(
                "mara", "n/a", List.of(new SimpleGrantedAuthority("ROLE_MANAGER")));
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

    record Payload(String number) {
    }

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
