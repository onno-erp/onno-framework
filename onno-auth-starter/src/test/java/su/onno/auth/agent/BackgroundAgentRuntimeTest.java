package su.onno.auth.agent;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import su.onno.access.AccessSubject;
import su.onno.agent.spi.AgentRuntime;
import su.onno.agent.spi.AgentTool;
import su.onno.agent.spi.AgentToolContributor;
import su.onno.agent.spi.AgentWorkspace;
import su.onno.auth.OnnoAuthAutoConfiguration;
import su.onno.error.OnnoException;

import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class BackgroundAgentRuntimeTest {
    private static final AutoConfigurations CONFIG = AutoConfigurations.of(AgentConfiguration.class, BackgroundAgentConfiguration.class);
    private static final String ENABLED = "onno.agent.background-enabled=true";
    private static final URI ENDPOINT = URI.create("https://example.invalid/chat/completions");
    private static final AccessSubject.User WORKER = AccessSubject.user("dispatch", Set.of("sales"));

    @Test
    void workerNeedsExplicitOptInAndServerCredentialsAndNoSession() {
        var runner = new ApplicationContextRunner().withConfiguration(CONFIG)
                .withConfiguration(AutoConfigurations.of(OnnoAuthAutoConfiguration.class))
                .withPropertyValues("onno.auth.enabled=false");
        runner.withPropertyValues("onno.agent.enabled=true", "OPENAI_API_KEY=test-key")
                .run(context -> assertThat(context).doesNotHaveBean(AgentRuntime.class));
        runner.withPropertyValues(ENABLED, "OPENAI_API_KEY=test-key").run(context -> {
            assertThat(context).hasSingleBean(AgentRuntime.class).doesNotHaveBean(AgentController.class);
        });
        new WebApplicationContextRunner().withConfiguration(CONFIG)
                .withPropertyValues(ENABLED, "OPENAI_API_KEY=", "onno.agent.openai.host-id=40a2e8e4-8e7c-49cc-ae8d-a3ad04e6aa56")
                .run(context -> assertThat(context.getStartupFailure()).hasRootCauseMessage(
                        "onno.agent.background-enabled requires a server-side provider key"));
    }

    @Test
    void exposesOnlyGrantedLookupsReturnsFinalAnswerAndChargesOneRun() {
        var client = RestClient.builder();
        var upstream = MockRestServiceServer.bindTo(client).build();
        var count = new AtomicInteger();
        AgentToolContributor contributor = context -> {
            assertThat(context.subject()).isEqualTo(WORKER);
            assertThat(context.automation()).isEqualTo("brief");
            assertThat(context.screen()).isEqualTo(AgentWorkspace.Screen.UNKNOWN);
            return List.of(new AgentTool("stock", "Stock", Map.of("type", "object"), args -> {
                if (!args.isEmpty()) throw new IllegalArgumentException("Invalid stock request");
                count.incrementAndGet();
                return AgentTool.Result.of("8 copies");
            }), new AgentTool("other", "Other", Map.of("type", "object"), args -> { throw new AssertionError(); }));
        };
        var runtime = new BackgroundAgentRuntime(new ChatCompletionsProvider(ENDPOINT, "key", "model", client.build()),
                new AgentQuota(0, 1), true, () -> null, () -> List.of(contributor));
        assertThatThrownBy(() -> runtime.run(request("propose_changes"))).hasMessageContaining("Unavailable");
        upstream.expect(requestTo(ENDPOINT)).andExpect(jsonPath("$.tools.length()").value(1))
                .andExpect(jsonPath("$.tools[0].function.name").value("stock"))
                .andExpect(jsonPath("$.messages[1].content").value("Order 123"))
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"content":"Checking","tool_calls":[{"index":0,"id":"a","function":{"name":"stock","arguments":"{}"}},{"index":1,"id":"b","function":{"name":"other","arguments":"{}"}},{"index":2,"id":"c","function":{"name":"stock","arguments":"{\\\"bad\\\":true}"}}]},"finish_reason":"tool_calls"}]}

                        """, MediaType.TEXT_EVENT_STREAM));
        upstream.expect(requestTo(ENDPOINT)).andExpect(jsonPath("$.messages[3].content").value("8 copies"))
                .andExpect(jsonPath("$.messages[4].content").value(org.hamcrest.Matchers.containsString("no tool named other")))
                .andExpect(jsonPath("$.messages[5].content").value(org.hamcrest.Matchers.containsString("Invalid stock request")))
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"content":"Eight available."},"finish_reason":"stop"}]}

                        """, MediaType.TEXT_EVENT_STREAM));
        var result = runtime.run(request("stock"));
        assertThat(result.text()).isEqualTo("Eight available.");
        assertThat(result.calls()).containsExactly("stock");
        assertThat(count.get()).isOne();
        assertThatThrownBy(() -> runtime.run(request("stock"))).isInstanceOfSatisfying(OnnoException.class,
                failure -> assertThat(failure.code()).isEqualTo("agent.error.rate"));
        upstream.verify();
    }

    @Test
    void noLookupsWhenDisabledAndNoPartialSuccess() {
        var client = RestClient.builder();
        var upstream = MockRestServiceServer.bindTo(client).build();
        var runtime = new BackgroundAgentRuntime(new ChatCompletionsProvider(ENDPOINT, "key", "model", client.build()),
                new AgentQuota(0, 0), false, () -> { throw new AssertionError(); }, () -> { throw new AssertionError(); });
        assertThatThrownBy(() -> runtime.run(request("stock"))).hasMessageContaining("workspace-access");
        assertThatThrownBy(() -> new AgentRuntime.Request("brief", AccessSubject.user("", Set.of()),
                "Summarize", "Order 123", Set.of())).hasMessageContaining("identity");
        upstream.expect(requestTo(ENDPOINT)).andExpect(jsonPath("$.tools").doesNotExist()).andRespond(withSuccess("""
                data: {"choices":[{"delta":{"content":"Half"},"finish_reason":"length"}]}

                """, MediaType.TEXT_EVENT_STREAM));
        assertThatThrownBy(() -> runtime.run(request())).isInstanceOfSatisfying(OnnoException.class,
                failure -> assertThat(failure.code()).isEqualTo("agent.error.outputLimit"));
        upstream.verify();
    }

    private static AgentRuntime.Request request(String... names) {
        return new AgentRuntime.Request("brief", WORKER, "Check stock", "Order 123", Set.of(names));
    }
}
