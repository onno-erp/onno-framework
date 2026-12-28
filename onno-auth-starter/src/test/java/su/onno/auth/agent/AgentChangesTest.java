package su.onno.auth.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpSession;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import su.onno.agent.spi.AgentChange;
import su.onno.agent.spi.AgentChange.Action;
import su.onno.agent.spi.AgentPermissions;
import su.onno.agent.spi.AgentPermissions.Level;
import su.onno.agent.spi.AgentTool;
import su.onno.agent.spi.AgentWorkspace;
import su.onno.error.OperationRejectedException;

import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** What the assistant proposes is saved by the user, once, and the assistant learns of it. */
class AgentChangesTest {
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final MockHttpSession session = new MockHttpSession();
    private final List<List<AgentChange>> written = new ArrayList<>();
    private final List<String> asked = new ArrayList<>();
    private final List<String> refusedTitles = new ArrayList<>();
    private final List<AgentPermissions> granted = new ArrayList<>();
    private String refusal;

    private final AgentWorkspace workspace = new AgentWorkspace() {
        @Override
        public Session open(Principal user, Screen screen) {
            return open(user, screen, AgentPermissions.ASK);
        }

        @Override
        public Session open(Principal user, Screen screen, AgentPermissions permissions) {
            granted.add(permissions);
            var change = AgentChange.save("catalogs/books", "Emma", null,
                    List.of(new AgentChange.Field("Price", "5", null)), Map.of("price", "SECRET-FORM"));
            return new Session("MAP", List.of(new AgentTool("propose_changes", "Propose", Map.of(), arguments ->
                    new AgentTool.Result("{}", null, permissions.save() == Level.AUTOMATIC ? carryOut(List.of(change)) : List.of(change)))));
        }

        @Override
        public List<AgentChange> apply(Principal user, List<AgentChange> changes) {
            if (refusal != null) throw new OperationRejectedException(refusal);
            return carryOut(changes);
        }
    };

    private List<AgentChange> carryOut(List<AgentChange> changes) {
        written.add(changes);
        return changes.stream().map(c -> refusedTitles.contains(c.title()) ? c.refused("Not now")
                : c.done(c.title(), "onno://catalogs/books/1", null,
                        AgentChange.of(Action.DELETE, c.entity(), c.title(), "onno://catalogs/books/1", Map.of("secret", "SECRET-UNDO")))).toList();
    }

    /** Proposes something whenever the user's message starts with "enter". */
    private final AgentProvider provider = new AgentProvider() {
        @Override
        public Status status(HttpSession session, String owner) { return Status.SERVER_KEY; }

        @Override
        public List<Model> models(HttpSession session, String owner) { return List.of(); }

        @Override
        public Exchange open(HttpSession session, String owner, List<Turn> context, AgentController.Send input,
                             String instructions, List<AgentTool> tools) {
            asked.add(context.getLast().text());
            return new Exchange() {
                private boolean called = !input.text().startsWith("enter");

                @Override
                public List<ToolCall> next(boolean toolsAllowed, Consumer<String> text) {
                    if (called) {
                        text.accept("Done");
                        return List.of();
                    }
                    called = true;
                    return List.of(new ToolCall("1", "propose_changes", "{}"));
                }

                @Override
                public void answer(ToolCall call, String content) {}
            };
        }
    };
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(
                    new AgentController(provider, new AgentQuota(0, 0), workspace, (data, max) -> data[0] == 'P' ? "a,b" : null,
                            new AgentPermissions(Level.AUTOMATIC, Level.ASK, Level.OFF, null), json))
            .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();

    @Test
    void theUserSavesAProposalOnce() throws Exception {
        var chat = send(null, "enter this");
        var changes = chat.at("/messages/1/changes");
        assertFalse(changes.path("applied").asBoolean());
        assertEquals("Emma", changes.at("/records/0/title").asText());
        assertFalse(chat.toString().contains("SECRET-FORM"));
        assertTrue(written.isEmpty());

        refusal = "Emma: price must be positive";
        apply(chat, changes).andExpect(status().isUnprocessableEntity()).andExpect(content().json("{\"detail\":\"Emma: price must be positive\"}"));
        refusal = null;
        var saved = read(apply(chat, changes).andExpect(status().isOk()));
        assertTrue(saved.at("/messages/1/changes/applied").asBoolean());
        assertEquals("onno://catalogs/books/1", saved.at("/messages/1/changes/records/0/link").asText());
        apply(chat, changes).andExpect(status().isConflict()).andExpect(content().json("{\"code\":\"agent.error.changes\"}"));
        assertEquals(1, written.size());

        send(chat, "thanks");
        assertTrue(asked.getLast().startsWith("[Application: what became of your changes: [{\"status\":\"done\""), asked.getLast());
        assertTrue(asked.getLast().endsWith("thanks"));
    }

    @Test
    void aNewerProposalReplacesAnUnsavedOne() throws Exception {
        var first = send(null, "enter this");
        var second = send(first, "enter that instead");
        assertTrue(asked.getLast().contains("waiting for the user's confirmation"), asked.getLast());
        apply(first, first.at("/messages/1/changes")).andExpect(status().isConflict());
        apply(first, second.at("/messages/3/changes")).andExpect(status().isOk());
        assertEquals(1, written.size());
    }

    @Test
    void whatWasSavedCanBeUndoneOnce() throws Exception {
        var chat = send(null, "enter this");
        var changes = chat.at("/messages/1/changes");
        undo(chat, changes).andExpect(status().isConflict());
        var saved = read(apply(chat, changes));
        assertEquals(1, saved.at("/messages/1/changes/undoable").asInt());
        assertFalse(saved.toString().contains("SECRET-UNDO"));

        refusedTitles.add("Emma");
        var refused = read(undo(chat, changes).andExpect(status().isOk()));
        assertEquals("Not now", refused.at("/messages/1/changes/records/0/message").asText());
        assertEquals("DONE", refused.at("/messages/1/changes/records/0/state").asText());
        refusedTitles.clear();
        var undone = read(undo(chat, changes).andExpect(status().isOk()));
        assertEquals("UNDONE", undone.at("/messages/1/changes/records/0/state").asText());
        assertEquals(Action.DELETE, written.getLast().getFirst().action());
        undo(chat, changes).andExpect(status().isConflict());
        send(chat, "thanks");
        assertTrue(asked.getLast().contains("undone by the user"), asked.getLast());
    }

    @Test
    void whatIsRefusedStaysOpenWithItsReason() throws Exception {
        var chat = send(null, "enter this");
        var changes = chat.at("/messages/1/changes");
        refusedTitles.add("Emma");
        var refused = read(apply(chat, changes).andExpect(status().isOk()));
        assertFalse(refused.at("/messages/1/changes/applied").asBoolean());
        assertEquals("Not now", refused.at("/messages/1/changes/records/0/message").asText());
        refusedTitles.clear();
        assertTrue(read(apply(chat, changes).andExpect(status().isOk())).at("/messages/1/changes/applied").asBoolean());
    }

    @Test
    void theApplicationLimitsWhatTheUserAllows() throws Exception {
        send(null, "hello");
        assertEquals(new AgentPermissions(Level.ASK, Level.ASK, Level.OFF, Level.ASK), granted.getLast());
        var body = Map.of("text", "enter this", "permissions", Map.of("save", "AUTOMATIC", "post", "AUTOMATIC", "delete", "AUTOMATIC", "commands", "OFF"));
        var chat = read(mvc.perform(post("/api/agent/conversations/messages").principal(() -> "alice").session(session)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk()));
        assertEquals(new AgentPermissions(Level.AUTOMATIC, Level.ASK, Level.OFF, Level.OFF), granted.getLast());
        assertTrue(chat.at("/messages/1/changes/applied").asBoolean());
        assertEquals(1, written.size());
        undo(chat, chat.at("/messages/1/changes")).andExpect(status().isOk());
    }

    @Test
    void aStoppedReplyStillShowsWhatItDid() {
        var run = new AgentRun();
        var tool = new AgentTool("save", "", Map.of(), arguments -> {
            run.stop();
            return new AgentTool.Result("{}", null, carryOut(List.of(AgentChange.save("catalogs/books", "Emma", null, List.of(), Map.of()))));
        });
        var reply = run.reply(new AgentProvider.Exchange() {
            @Override
            public List<AgentProvider.ToolCall> next(boolean toolsAllowed, Consumer<String> text) {
                return List.of(new AgentProvider.ToolCall("1", "save", "{}"));
            }

            @Override
            public void answer(AgentProvider.ToolCall call, String content) {}
        }, List.of(tool), AgentRun.Listener.SILENT);
        assertEquals(1, reply.changes().size());
    }

    @Test
    void anotherUserCannotSaveIt() throws Exception {
        var chat = send(null, "enter this");
        mvc.perform(post(path(chat, chat.at("/messages/1/changes"))).principal(() -> "bob").session(session))
                .andExpect(status().isNotFound());
        assertTrue(written.isEmpty());
    }

    @Test
    void readsAWorkbookAsText() throws Exception {
        var body = Map.of("text", "look", "files", List.of(Map.of("name", "stock.xlsx", "data", new byte[] {'P', 'K', 3, 4, 0})));
        var chat = read(mvc.perform(post("/api/agent/conversations/messages").principal(() -> "alice").session(session)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body))).andExpect(status().isOk()));
        assertEquals(5, chat.at("/messages/0/files/0/size").asInt());
        assertTrue(asked.getLast().contains("a,b"));
    }

    private JsonNode send(JsonNode chat, String text) throws Exception {
        String path = "/api/agent/conversations" + (chat == null ? "" : "/" + chat.path("id").asText()) + "/messages";
        return read(mvc.perform(post(path).principal(() -> "alice").session(session).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("text", text)))).andExpect(status().isOk()));
    }

    private ResultActions apply(JsonNode chat, JsonNode changes) throws Exception {
        return mvc.perform(post(path(chat, changes)).principal(() -> "alice").session(session));
    }

    private ResultActions undo(JsonNode chat, JsonNode changes) throws Exception {
        return mvc.perform(post(path(chat, changes).replaceFirst("apply$", "undo")).principal(() -> "alice").session(session));
    }

    private static String path(JsonNode chat, JsonNode changes) {
        return "/api/agent/conversations/" + chat.path("id").asText() + "/changes/" + changes.path("id").asText() + "/apply";
    }

    private JsonNode read(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
    }
}
