package su.onno.auth.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;
import su.onno.agent.spi.AgentTool;
import su.onno.agent.spi.AgentWorkspace;
import su.onno.auth.agent.AgentProvider.ToolCall;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Replies that use tools, are streamed, or are stopped. */
class AgentToolsTest {
    private static final String SEND = "/api/agent/conversations/messages";
    private static final URI CHAT = URI.create("https://example.invalid/v1/chat/completions");

    private final List<Map<String, Object>> looked = new ArrayList<>();
    private final List<AgentWorkspace.Screen> screens = new ArrayList<>();
    private final AgentTool find = new AgentTool("find_records", "Find", Map.of("type", "object"), arguments -> {
        looked.add(arguments);
        if (arguments.containsKey("bad")) throw new IllegalArgumentException("Unknown field bad");
        return AgentTool.Result.of("{\"total\":1}");
    });
    private final AgentTool open = new AgentTool("open_in_app", "Open", Map.of("type", "object"),
            arguments -> new AgentTool.Result("{\"opened\":true}", (String) arguments.get("link")));
    private final AgentWorkspace workspace = (user, screen) -> {
        screens.add(screen);
        return new AgentWorkspace.Session("MAP OF " + user.getName(), List.of(find, open));
    };

    private MockMvc mvc(AgentProvider provider) {
        return MockMvcBuilders.standaloneSetup(new AgentController(provider, new AgentQuota(0, 0), workspace, new ObjectMapper().findAndRegisterModules()))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
    }

    @Test
    void chatCompletionsCallsToolsAndStreamsTheReply() throws Exception {
        var client = RestClient.builder();
        var upstream = MockRestServiceServer.bindTo(client).build();
        upstream.expect(requestTo(CHAT))
                .andExpect(jsonPath("$.messages[0].content").value(containsString("MAP OF alice")))
                .andExpect(jsonPath("$.tools[0].function.name").value("find_records"))
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"find_records","arguments":"{\\"entity\\":"}}]}}]}

                        data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"documents/orders\\"}"}}]}}]}

                        data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}

                        data: [DONE]

                        """, MediaType.TEXT_EVENT_STREAM));
        upstream.expect(requestTo(CHAT))
                .andExpect(jsonPath("$.messages[2].tool_calls[0].id").value("c1"))
                .andExpect(jsonPath("$.messages[3].role").value("tool"))
                .andExpect(jsonPath("$.messages[3].tool_call_id").value("c1"))
                .andExpect(jsonPath("$.messages[3].content").value("{\"total\":1}"))
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"content":"One order."},"finish_reason":"stop"}]}

                        """, MediaType.TEXT_EVENT_STREAM));

        var response = mvc(new ChatCompletionsProvider(CHAT, "k", "m", client.build()))
                .perform(post(SEND).principal(() -> "alice").accept(MediaType.TEXT_EVENT_STREAM, MediaType.APPLICATION_JSON)
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"text":"How many?","screen":{"path":"/documents/orders","pages":[
                                  {"path":"/ops","title":"Operations"},{"path":"javascript:x","title":"No"},{"path":"/x","title":" "}]}}"""))
                .andExpect(status().isOk())
                .andReturn().getResponse();
        upstream.verify();
        assertTrue(response.getContentType().startsWith("text/event-stream"));
        assertEquals("no-store", response.getHeader(HttpHeaders.CACHE_CONTROL));
        assertEquals(List.of("started", "activity", "text", "done"), events(response.getContentAsString()));
        assertTrue(response.getContentAsString().contains("{\"tool\":\"find_records\",\"subject\":\"documents/orders\"}"));
        assertEquals(List.of(Map.of("entity", "documents/orders")), looked);
        assertEquals(new AgentWorkspace.Screen("/documents/orders", List.of(new AgentWorkspace.Page("/ops", "Operations"))),
                screens.getFirst());
    }

    @Test
    void theResponsesApiGetsItsOwnOutputBackBeforeTheToolResult() throws Exception {
        var client = RestClient.builder();
        var upstream = MockRestServiceServer.bindTo(client).build();
        var address = OpenAiResponses.RESOURCE + "/responses";
        upstream.expect(requestTo(address))
                .andExpect(jsonPath("$.tools[1].name").value("open_in_app"))
                .andExpect(jsonPath("$.tools[1].strict").value(false))
                .andRespond(withSuccess("""
                        data: {"type":"response.output_item.done","item":{"type":"reasoning","id":"r1","encrypted_content":"sealed"}}

                        data: {"type":"response.output_item.done","item":{"type":"function_call","id":"f1","call_id":"c1","name":"open_in_app","arguments":"{\\"link\\":\\"onno://ops\\"}"}}

                        data: {"type":"response.completed"}

                        """, MediaType.TEXT_EVENT_STREAM));
        upstream.expect(requestTo(address))
                .andExpect(jsonPath("$.input[1].encrypted_content").value("sealed"))
                .andExpect(jsonPath("$.input[2].call_id").value("c1"))
                .andExpect(jsonPath("$.input[3].type").value("function_call_output"))
                .andExpect(jsonPath("$.input[3].output").value("{\"opened\":true}"))
                .andRespond(withSuccess("data: {\"type\":\"response.completed\"}\n\n", MediaType.TEXT_EVENT_STREAM));

        var provider = new OpenAiApiKeyProvider("key", "model", new OpenAiResponses(client.build()));
        var body = mvc(provider).perform(post(SEND).principal(() -> "alice").accept(MediaType.TEXT_EVENT_STREAM)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Open operations\"}"))
                .andReturn().getResponse().getContentAsString();
        upstream.verify();
        // The model opened the screen and said nothing more; that is a reply, not a failure.
        assertEquals(List.of("started", "activity", "open", "done"), events(body));
        assertTrue(body.contains("(<onno://ops>)"));
    }

    @Test
    void aMistakenCallIsExplainedToTheModelAndAnUnexpectedFailureIsNot() {
        var results = new ArrayList<String>();
        var broken = new AgentTool("broken", "", Map.of(), arguments -> { throw new IllegalStateException("jdbc:secret"); });
        var exchange = new Script(results,
                List.of(new ToolCall("1", "find_records", "{\"bad\":1}"), new ToolCall("2", "nope", "{}"),
                        new ToolCall("3", "find_records", "{oops"), new ToolCall("4", "broken", ""), new ToolCall("5", "find_records", "null")),
                List.of());
        assertEquals("said 2", new AgentRun().reply(exchange, List.of(find, broken), AgentRun.Listener.SILENT).text());
        assertTrue(results.get(0).contains("Unknown field bad"));
        assertTrue(results.get(1).contains("no tool named nope"));
        assertTrue(results.get(2).contains("not valid JSON"));
        assertFalse(results.get(3).contains("secret"));
        assertEquals("{\"total\":1}", results.get(4));
    }

    @Test
    void aBatchThatExceedsTheRemainingToolBudgetDoesNotRunPartially() {
        var results = new ArrayList<String>();
        var call = new ToolCall("1", "find_records", "{}");
        var exchange = new Script(results, List.of(call), java.util.Collections.nCopies(64, call));
        var failure = assertThrows(AgentHttp.Failure.class,
                () -> new AgentRun().reply(exchange, List.of(find), AgentRun.Listener.SILENT));
        assertEquals("agent.error.outputLimit", failure.code());
        assertEquals(1, results.size());
    }

    @Test
    void aModelThatNeverStopsLookingIsMadeToAnswer() {
        var allowed = new ArrayList<Boolean>();
        var exchange = new AgentProvider.Exchange() {
            @Override
            public List<ToolCall> next(boolean toolsAllowed, Consumer<String> text) {
                allowed.add(toolsAllowed);
                if (!toolsAllowed) text.accept("Enough.");
                return toolsAllowed ? List.of(new ToolCall("1", "find_records", "{}")) : List.of();
            }

            @Override
            public void answer(ToolCall call, String content) {}
        };
        assertEquals("Enough.", new AgentRun().reply(exchange, List.of(find), AgentRun.Listener.SILENT).text());
        assertEquals(16, allowed.size());
        assertEquals(1, allowed.stream().filter(each -> !each).count());
    }

    @Test
    void stoppingKeepsWhatWasSaidAndFreesTheConversation() throws Exception {
        var speaking = new CountDownLatch(1);
        var provider = new StuckProvider("Half an answer", speaking);
        var mvc = mvc(provider);
        var session = new MockHttpSession();
        var reply = CompletableFuture.supplyAsync(() -> {
            try {
                return mvc.perform(post(SEND).session(session).principal(() -> "alice").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Tell me everything\"}")).andReturn().getResponse();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertTrue(speaking.await(5, TimeUnit.SECONDS));
        String id = provider.conversation(session);
        // A page reloaded at this moment finds the chat and what was asked.
        mvc.perform(get("/api/agent/conversations").session(session).principal(() -> "alice"))
                .andExpect(content().string(containsString("\"title\":\"Tell me everything\"")));
        mvc.perform(get("/api/agent/conversations/" + id).session(session).principal(() -> "alice"))
                .andExpect(content().string(containsString("\"replying\":\"Tell me everything\"")));
        mvc.perform(post("/api/agent/conversations/" + id + "/stop").session(session).principal(() -> "bob"))
                .andExpect(status().isNotFound());
        mvc.perform(post("/api/agent/conversations/" + id + "/stop").session(session).principal(() -> "alice"))
                .andExpect(status().isNoContent());
        assertTrue(reply.get(5, TimeUnit.SECONDS).getContentAsString().contains("Half an answer"));
        mvc.perform(get("/api/agent/conversations/" + id).session(session).principal(() -> "alice"))
                .andExpect(content().string(containsString("Half an answer")));
    }

    @Test
    void stoppingBeforeAnythingWasSaidReportsThat() {
        var run = new AgentRun();
        run.stop();
        var failure = assertThrows(AgentHttp.Failure.class,
                () -> run.reply(new Script(new ArrayList<>(), List.of()), List.of(), AgentRun.Listener.SILENT));
        assertEquals("agent.error.stopped", failure.code());
        assertFalse(Thread.interrupted());
    }

    @Test
    void aReplyLeadsBackToWhatItOpened() {
        var opening = new ToolCall("1", "open_in_app", "{\"link\":\"onno://ops\"}");
        var reply = new AgentRun().reply(new Script(new ArrayList<>(), List.of(opening), List.of()), List.of(open),
                AgentRun.Listener.SILENT);
        assertEquals("said 2\n\n[↗](<onno://ops>)", reply.text());

        var prefilled = new ToolCall("1", "open_in_app", "{\"link\":\"onno://catalogs/customers/new?description=a > b (EU)\"}");
        reply = new AgentRun().reply(new Script(new ArrayList<>(), List.of(prefilled), List.of()), List.of(open),
                AgentRun.Listener.SILENT);
        assertEquals("said 2\n\n[↗](<onno://catalogs/customers/new?description=a %3E b (EU)>)", reply.text());
    }

    @Test
    void whatWasAlreadyReadSurvivesAFailure() throws Exception {
        var client = RestClient.builder();
        var upstream = MockRestServiceServer.bindTo(client).build();
        upstream.expect(requestTo(CHAT)).andRespond(withSuccess("""
                data: {"choices":[{"delta":{"content":"The first half"},"finish_reason":"length"}]}

                """, MediaType.TEXT_EVENT_STREAM));
        var body = mvc(new ChatCompletionsProvider(CHAT, "k", "m", client.build()))
                .perform(post(SEND).principal(() -> "alice").accept(MediaType.TEXT_EVENT_STREAM)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Everything\"}"))
                .andReturn().getResponse().getContentAsString();
        assertEquals(List.of("started", "text", "done"), events(body));
        assertTrue(body.contains("{\"role\":\"assistant\",\"text\":\"The first half\",\"error\":\"agent.error.outputLimit\"}"), body);
    }

    @Test
    void aStopDuringALookupKeepsTheScreenWhereItIs() {
        var run = new AgentRun();
        var opened = new ArrayList<String>();
        var slow = new AgentTool("open_in_app", "", Map.of(), arguments -> {
            run.stop();
            return new AgentTool.Result("{}", "onno://ops");
        });
        var failure = assertThrows(AgentHttp.Failure.class, () -> run.reply(
                new Script(new ArrayList<>(), List.of(new ToolCall("1", "open_in_app", "{}")), List.of()), List.of(slow),
                new AgentRun.Listener() {
                    @Override
                    public void open(String link) { opened.add(link); }
                }));
        assertEquals("agent.error.stopped", failure.code());
        assertEquals(List.of(), opened);
    }

    @Test
    void toolCallsWithoutAnIndexAreToldApartByTheirIds() throws Exception {
        var client = RestClient.builder();
        var upstream = MockRestServiceServer.bindTo(client).build();
        upstream.expect(requestTo(CHAT)).andRespond(withSuccess("""
                data: {"choices":[{"delta":{"tool_calls":[{"id":"a","function":{"name":"find_records","arguments":"{\\"entity\\":"}}]}}]}

                data: {"choices":[{"delta":{"tool_calls":[{"function":{"arguments":"\\"one\\"}"}}]}}]}

                data: {"choices":[{"delta":{"tool_calls":[{"id":"b","function":{"name":"find_records","arguments":"{\\"entity\\":\\"two\\"}"}}]},"finish_reason":"tool_calls"}]}

                """, MediaType.TEXT_EVENT_STREAM));
        upstream.expect(requestTo(CHAT)).andRespond(withSuccess("""
                data: {"choices":[{"delta":{"content":"Done"},"finish_reason":"stop"}]}

                """, MediaType.TEXT_EVENT_STREAM));
        mvc(new ChatCompletionsProvider(CHAT, "k", "m", client.build())).perform(post(SEND).principal(() -> "alice")
                .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Both\"}")).andExpect(status().isOk());
        assertEquals(List.of(Map.of("entity", "one"), Map.of("entity", "two")), looked);
    }

    @Test
    void signingOutWhileAReplyIsWrittenIsNotAnError() throws Exception {
        var session = new MockHttpSession();
        var provider = new StuckProvider("Half", new CountDownLatch(1)) {
            @Override
            public Exchange open(jakarta.servlet.http.HttpSession s, String owner, List<Turn> context,
                                 AgentController.Send input, String instructions, List<AgentTool> tools) {
                s.invalidate();
                throw AgentHttp.failure(org.springframework.http.HttpStatus.CONFLICT, "agent.error.reconnect");
            }
        };
        mvc(provider).perform(post(SEND).session(session).principal(() -> "alice")
                .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Hello\"}")).andExpect(status().isConflict());
    }

    private static List<String> events(String body) {
        return body.lines().filter(line -> line.startsWith("event: ")).map(line -> line.substring(7)).toList();
    }

    /** Asks for the given calls turn by turn, saying "said n" on the last one. */
    private static final class Script implements AgentProvider.Exchange {
        private final List<List<ToolCall>> turns;
        private final List<String> results;
        private int turn;

        @SafeVarargs
        Script(List<String> results, List<ToolCall>... turns) {
            this.results = results;
            this.turns = List.of(turns);
        }

        @Override
        public List<ToolCall> next(boolean toolsAllowed, Consumer<String> text) {
            var calls = turns.get(turn++);
            if (calls.isEmpty()) text.accept("said " + turn);
            return calls;
        }

        @Override
        public void answer(ToolCall call, String content) { results.add(content); }
    }

    /** Says something and then waits forever, like a provider in the middle of a long answer. */
    private static class StuckProvider implements AgentProvider {
        private final String said;
        private final CountDownLatch speaking;

        StuckProvider(String said, CountDownLatch speaking) {
            this.said = said;
            this.speaking = speaking;
        }

        /** The browser learns it from the {@code started} event; here it is read off the session. */
        String conversation(MockHttpSession session) {
            var history = String.valueOf(session.getAttribute(AgentController.class.getName() + ".history"));
            return history.replaceFirst("(?s).*?id=([0-9a-f-]{36}).*", "$1");
        }

        @Override
        public Status status(jakarta.servlet.http.HttpSession session, String owner) { return Status.SERVER_KEY; }

        @Override
        public List<Model> models(jakarta.servlet.http.HttpSession session, String owner) { return List.of(); }

        @Override
        public Exchange open(jakarta.servlet.http.HttpSession session, String owner, List<Turn> context,
                             AgentController.Send input, String instructions, List<AgentTool> tools) {
            return new Exchange() {
                @Override
                public List<ToolCall> next(boolean toolsAllowed, Consumer<String> text) {
                    text.accept(said);
                    speaking.countDown();
                    try {
                        Thread.sleep(60_000);
                    } catch (InterruptedException e) {
                        throw new IllegalStateException("cut short", e);
                    }
                    return List.of();
                }

                @Override
                public void answer(ToolCall call, String content) {}
            };
        }
    }
}
