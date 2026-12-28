package su.onno.auth.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Files attached to a message, from the request to the provider's wire format. */
class AgentFilesTest {
    private static final URI CHAT = URI.create("https://example.invalid/v1/chat/completions");
    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0};
    private static final byte[] PDF = "%PDF-1.7".getBytes(StandardCharsets.US_ASCII);
    private static final byte[] CSV = "title,price\nКнига,10".getBytes(StandardCharsets.UTF_8);

    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final RestClient.Builder client = RestClient.builder();
    private final MockRestServiceServer upstream = MockRestServiceServer.bindTo(client).build();
    private final MockHttpSession session = new MockHttpSession();

    private MockMvc mvc(AgentProvider provider) {
        return MockMvcBuilders.standaloneSetup(new AgentController(provider, new AgentQuota(0, 0), null, json))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
    }

    private ResultActions send(MockMvc mvc, String id, String text, AgentFiles.Upload... files) throws Exception {
        return mvc.perform(post("/api/agent/conversations" + (id == null ? "" : "/" + id) + "/messages").session(session)
                .principal(() -> "alice").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("text", text, "files", List.of(files)))));
    }

    private static AgentFiles.Upload file(String name, byte[] data) {
        return new AgentFiles.Upload(name, data);
    }

    @Test
    void chatCompletionsGetsTextWrittenOutAndTheRestAsPartsAlsoForFollowUps() throws Exception {
        for (int request = 0; request < 2; request++) {
            upstream.expect(requestTo(CHAT))
                    .andExpect(jsonPath("$.messages[1].content[0].text").value(org.hamcrest.Matchers.matchesPattern("(?s)<attached_file_(\\S+) name=\"prices.csv\">\ntitle,price\nКнига,10\n</attached_file_\\1>")))
                    .andExpect(jsonPath("$.messages[1].content[1].image_url.url").value("data:image/png;base64,iVBORwA="))
                    .andExpect(jsonPath("$.messages[1].content[2].file.filename").value("scan.pdf"))
                    .andExpect(jsonPath("$.messages[1].content[2].file.file_data").value("data:application/pdf;base64,JVBERi0xLjc="))
                    .andRespond(withSuccess("data: {\"choices\":[{\"delta\":{\"content\":\"Read\"},\"finish_reason\":\"stop\"}]}\n\n", MediaType.TEXT_EVENT_STREAM));
        }
        var mvc = mvc(new ChatCompletionsProvider(CHAT, "k", "m", client.build()));
        // Files alone are a message; the first one names the chat, and a path or a quote does not survive in a name.
        JsonNode chat = json.readTree(send(mvc, null, "", file("C:\\x\\prices.csv", CSV), file("shelf.png", PNG), file("scan.pdf", PDF))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertEquals("prices.csv", chat.path("title").asText());
        assertEquals(json.readTree("{\"name\":\"shelf.png\",\"type\":\"image/png\",\"size\":5}"), chat.at("/messages/0/files/1"));
        assertTrue(chat.at("/messages/1/files").isMissingNode());
        send(mvc, chat.path("id").asText(), "And now?").andExpect(status().isOk());
        upstream.verify();
    }

    @Test
    void theResponsesApiGetsItsOwnParts() throws Exception {
        upstream.expect(requestTo(OpenAiResponses.RESOURCE + "/responses"))
                .andExpect(jsonPath("$.input[0].content[0].type").value("input_text"))
                .andExpect(jsonPath("$.input[0].content[1].type").value("input_image"))
                .andExpect(jsonPath("$.input[0].content[1].image_url").value("data:image/png;base64,iVBORwA="))
                .andExpect(jsonPath("$.input[0].content[2].type").value("input_file"))
                .andExpect(jsonPath("$.input[0].content[2].filename").value("scan.pdf"))
                .andRespond(withSuccess("""
                        data: {"type":"response.output_text.delta","delta":"Read"}

                        data: {"type":"response.completed"}

                        """, MediaType.TEXT_EVENT_STREAM));
        send(mvc(new OpenAiApiKeyProvider("k", "m", new OpenAiResponses(client.build()))), null, "Look", file("shelf.png", PNG), file("scan.pdf", PDF))
                .andExpect(status().isOk());
        upstream.verify();
    }

    @Test
    void aModelThatRefusesFilesIsNamedAsTheReason() throws Exception {
        upstream.expect(requestTo(CHAT)).andRespond(withStatus(HttpStatus.BAD_REQUEST));
        send(mvc(new ChatCompletionsProvider(CHAT, "k", "m", client.build())), null, "Look", file("shelf.png", PNG))
                .andExpect(status().isBadGateway())
                .andExpect(content().json("{\"code\":\"agent.error.fileRejected\"}"));
    }

    @Test
    void refusesWhatAModelCannotRead() {
        assertRefused("agent.error.fileType", file("stock.xlsx", new byte[] {'P', 'K', 3, 4, 0}));
        assertRefused("agent.error.fileType", file("old.csv", "Книга".getBytes(java.nio.charset.Charset.forName("windows-1251"))));
        assertRefused("agent.error.fileType", new AgentFiles.Upload("nothing", null));
        assertRefused("agent.error.fileCount", Collections.nCopies(6, file("a.txt", CSV)).toArray(AgentFiles.Upload[]::new));
        assertRefused("agent.error.fileText", file("a.txt", text(150)), file("b.txt", text(150)));
        assertRefused("agent.error.fileSize", file("a.png", Arrays.copyOf(PNG, 6 << 20)), file("b.png", Arrays.copyOf(PNG, 6 << 20)));
    }

    @Test
    void refusesAnOversizedRequestUnread() throws Exception {
        mvc(new ChatCompletionsProvider(CHAT, "k", "m", client.build()))
                .perform(post("/api/agent/conversations/messages").principal(() -> "alice")
                        .contentType(MediaType.APPLICATION_JSON).content(new byte[15 << 20]))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(content().json("{\"code\":\"agent.error.fileSize\"}"));
    }

    @Test
    void keepsTheFileInUseRatherThanTheOneThatNoLongerFits() {
        var files = new AgentFiles();
        var older = AgentFiles.accept(List.of(file("older.png", Arrays.copyOf(PNG, 6 << 20))));
        var newer = AgentFiles.accept(List.of(file("newer.png", Arrays.copyOf(PNG, 6 << 20))));
        files.keep(older);
        files.keep(newer);
        var chat = List.of(message(older), message(newer));
        assertEquals(newer, files.turns(chat, List.of()).get(1).files());
        for (int i = 0; i < 6; i++) files.keep(AgentFiles.accept(List.of(file(i + ".png", Arrays.copyOf(PNG, 9 << 20)))));
        assertEquals(newer, files.turns(chat, List.of()).get(1).files());
    }

    private static AgentController.Message message(List<AgentFiles.Attached> files) {
        return new AgentController.Message("user", "Look", null, files.stream().map(AgentFiles.Attached::info).toList());
    }

    @Test
    void forgottenAndCrowdedOutFilesAreAskedForAgain() {
        var files = new AgentFiles();
        var attached = AgentFiles.accept(List.of(file("a.png", Arrays.copyOf(PNG, 6 << 20)), file("\"><b>.txt", CSV)));
        var infos = attached.stream().map(AgentFiles.Attached::info).toList();
        var message = new AgentController.Message("user", "Look", null, infos);
        files.keep(attached);
        var newer = AgentFiles.accept(List.of(file("c.png", Arrays.copyOf(PNG, 6 << 20))));
        var latest = new AgentController.Message("user", "", null, newer.stream().map(AgentFiles.Attached::info).toList());

        var turns = files.turns(List.of(message, latest), newer);
        assertTrue(turns.get(0).text().contains("\"a.png\" is no longer available"));
        assertTrue(turns.get(0).text().contains(" name=\"b .txt\">\n"), turns.get(0).text());
        assertEquals(newer, turns.get(1).files());
        assertEquals("", turns.get(1).text());

        files.forget(infos);
        assertTrue(files.turns(List.of(message), List.of()).getFirst().text().contains("b .txt\" is no longer"));
    }

    @Test
    void keepsNoMoreThanItHasRoomFor() {
        var files = new AgentFiles();
        var first = AgentFiles.accept(List.of(file("first.png", Arrays.copyOf(PNG, 9 << 20))));
        files.keep(first);
        for (int i = 0; i < 7; i++) files.keep(AgentFiles.accept(List.of(file(UUID.randomUUID() + ".png", Arrays.copyOf(PNG, 9 << 20)))));
        var message = new AgentController.Message("user", "Look", null, List.of(first.getFirst().info()));
        assertTrue(files.turns(List.of(message), List.of()).getFirst().files().isEmpty());
    }

    private static byte[] text(int kilobytes) {
        return "x".repeat(kilobytes * 1024).getBytes(StandardCharsets.US_ASCII);
    }

    private static void assertRefused(String code, AgentFiles.Upload... files) {
        assertEquals(code, assertThrows(AgentHttp.Failure.class, () -> AgentFiles.accept(List.of(files))).code());
    }
}
