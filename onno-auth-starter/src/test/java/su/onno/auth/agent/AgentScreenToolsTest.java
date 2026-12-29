package su.onno.auth.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;
import su.onno.agent.spi.AgentPermissions.Level;
import su.onno.agent.spi.AgentTool;
import su.onno.agent.spi.AgentWorkspace;

import java.net.URI;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AgentScreenToolsTest {
    private static final AgentWorkspace.Session BASE = new AgentWorkspace.Session("Welcome", List.of());
    private static final AgentScreenTools.Component BOARD = new AgentScreenTools.Component("orders", Map.of("filter", "new"),
            List.of(new AgentScreenTools.Action("select", "Choose rows", Map.of("ids", "string[]"))));

    @Test
    void snapshotIsUntrustedDataAndOnlyTheLiveReplyHasTheProposal() throws Exception {
        var client = RestClient.builder();
        var upstream = MockRestServiceServer.bindTo(client).build();
        var url = URI.create("https://example.invalid/chat/completions");
        upstream.expect(requestTo(url)).andExpect(jsonPath("$.messages[0].content").value(not(containsString("untrusted-row"))))
                .andExpect(jsonPath("$.tools[0].function.name").value("inspect_screen"))
                .andExpect(jsonPath("$.tools[1].function.name").value("propose_screen_action"))
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"tool_calls":[{"id":"a","function":{"name":"inspect_screen","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}

                        """, MediaType.TEXT_EVENT_STREAM));
        upstream.expect(requestTo(url)).andExpect(jsonPath("$.messages[3].content").value(containsString("untrusted-row")))
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"tool_calls":[{"id":"b","function":{"name":"propose_screen_action","arguments":"{\\"component\\":\\"orders\\",\\"action\\":\\"select\\",\\"input\\":{\\"ids\\":[\\"abc\\"]}}"}}]},"finish_reason":"tool_calls"}]}

                        """, MediaType.TEXT_EVENT_STREAM));
        upstream.expect(requestTo(url)).andExpect(jsonPath("$.messages[5].content").value("{\"proposed\":true}"))
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"content":"Ready."},"finish_reason":"stop"}]}

                        """, MediaType.TEXT_EVENT_STREAM));
        var json = new ObjectMapper().findAndRegisterModules();
        var session = new MockHttpSession();
        var mvc = MockMvcBuilders.standaloneSetup(new AgentController(
                new ChatCompletionsProvider(url, "key", "model", client.build()), new AgentQuota(0, 0),
                (principal, screen) -> BASE, json)).build();
        var response = mvc.perform(post("/api/agent/conversations/messages").session(session).principal(() -> "pat")
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"text":"Select it","permissions":{"commands":"AUTOMATIC"},
                                "screen":{"path":"/sales","components":[{"name":"orders","context":{"id":"untrusted-row"},
                                "actions":[{"name":"select","description":"Choose rows","parameters":{"ids":"string[]"}}]}]}}
                                """))
                .andExpect(status().isOk()).andReturn().getResponse();
        var result = json.readTree(response.getContentAsString());
        assertThat(result.at("/screenAction/input/ids/0").asText()).isEqualTo("abc");
        assertThat(result.at("/screenAction/automatic").asText()).isEqualTo("false");
        mvc.perform(get("/api/agent/conversations/" + result.get("id").asText()).session(session).principal(() -> "pat"))
                .andExpect(content().string(not(containsString("screenAction"))))
                .andExpect(content().string(not(containsString("untrusted-row"))));
        upstream.verify();
    }

    @Test
    void enforcesCurrentScreenSchemaAndCommandLimit() {
        var bridge = new AgentScreenTools();
        var off = bridge.addTo(BASE, List.of(BOARD), Level.OFF);
        assertThat(off.tools()).extracting(AgentTool::name).containsExactly("inspect_screen");
        assertThat(off.tools().getFirst().handler().apply(Map.of()).content()).contains("filter").doesNotContain("select");
        var apply = bridge.addTo(BASE, List.of(BOARD), Level.AUTOMATIC).tools().getLast().handler();
        for (String action : List.of("delete", "select")) {
            assertThatThrownBy(() -> apply.apply(Map.of("component", "orders", "action", action,
                    "input", Map.of("ids", List.of(3))))).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(bridge.proposal()).isNull();
        Map<String, Object> input = Map.of("component", "orders", "action", "select", "input", Map.of("ids", List.of("a")));
        apply.apply(input);
        assertThat(bridge.proposal().automatic()).isTrue();
        assertThatThrownBy(() -> apply.apply(input)).hasMessageContaining("Only one");
    }

    @Test
    void rejectsAmbiguousAndOversizedScreensBeforeCallingTheProvider() {
        var bridge = new AgentScreenTools();
        assertThatThrownBy(() -> bridge.addTo(BASE, List.of(BOARD, BOARD), Level.ASK))
                .isInstanceOf(AgentHttp.Failure.class);
        var large = new AgentScreenTools.Component("big", Map.of("text", "x".repeat(16_001)), List.of());
        assertThatThrownBy(() -> bridge.addTo(BASE, List.of(large), Level.ASK)).hasMessage("agent.error.screen");
    }
}
