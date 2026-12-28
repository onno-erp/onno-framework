package su.onno.auth.agent;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;

import java.net.URI;

import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ChatCompletionsProviderTest {
    private static final URI ENDPOINT = URI.create("https://example.invalid/v1/openai/chat/completions");
    private static final String SEND_PATH = "/api/agent/conversations/messages";

    private final RestClient.Builder client = RestClient.builder();
    private final MockRestServiceServer upstream = MockRestServiceServer.bindTo(client).build();
    private final ChatCompletionsProvider provider =
            new ChatCompletionsProvider(ENDPOINT, "fixture-key", "fixture-model", client.build());
    private final org.springframework.test.web.servlet.MockMvc mvc =
            MockMvcBuilders.standaloneSetup(new AgentController(provider, new AgentQuota(0, 0), null, new com.fasterxml.jackson.databind.ObjectMapper()))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();

    @Test
    void sendsChatCompletionsAndSavesTheReply() throws Exception {
        upstream.expect(requestTo(ENDPOINT))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer fixture-key"))
                .andExpect(jsonPath("$.model").value("fixture-model"))
                .andExpect(jsonPath("$.messages[0].role").value("system"))
                .andExpect(jsonPath("$.messages[1].role").value("user"))
                .andExpect(jsonPath("$.messages[1].content").value("Hello"))
                .andExpect(jsonPath("$.stream").value(true))
                .andExpect(jsonPath("$.tools").doesNotExist())
                .andRespond(withSuccess("""
                        data: {"choices":[{"delta":{"role":"assistant","content":"Hi from "}}]}

                        data: {"choices":[{"delta":{"content":"the provider"}}]}

                        data: {"choices":[{"delta":{},"finish_reason":"stop"}]}

                        data: [DONE]

                        """, MediaType.TEXT_EVENT_STREAM));

        mvc.perform(post(SEND_PATH).principal(() -> "alice").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Hello\"}"))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("Hi from the provider")));
        upstream.verify();
    }

    @Test
    void aBrokenOffStreamIsSavedAsSuch() throws Exception {
        upstream.expect(requestTo(ENDPOINT)).andRespond(withSuccess("""
                data: {"choices":[{"delta":{"content":"Half an ans"}}]}

                """, MediaType.TEXT_EVENT_STREAM));
        mvc.perform(post(SEND_PATH).principal(() -> "alice").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Hello\"}"))
                .andExpect(status().isOk())
                .andExpect(content().json("{\"messages\":[{},{\"text\":\"Half an ans\",\"error\":\"agent.error.incomplete\"}]}"));
    }

    @Test
    void rejectsAnUnavailableModelBeforeCallingTheProvider() throws Exception {
        mvc.perform(post(SEND_PATH).principal(() -> "alice").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Hello\",\"model\":\"other-model\"}"))
                .andExpect(status().isBadRequest());
        upstream.verify();
    }

    @Test
    void reportsRejectedCredentialsWithoutReturningUpstreamDetails() throws Exception {
        upstream.expect(requestTo(ENDPOINT))
                .andRespond(withStatus(HttpStatus.UNAUTHORIZED)
                        .body("{\"error\":{\"message\":\"private upstream detail\"}}"));
        mvc.perform(post(SEND_PATH).principal(() -> "alice").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Hello\"}"))
                .andExpect(status().isBadGateway())
                .andExpect(content().json("{\"code\":\"agent.error.providerAccess\",\"detail\":\"Bad Gateway\"}"));
        upstream.verify();
    }
}
