package su.onno.auth.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AgentConnectionControllerTest {
    private static final String API = "/api/agent";
    private static final String ISSUER = OpenAiChatGptOAuth.ISSUER;
    private static final String CLIENT = "oaiapp_test";
    private final ObjectMapper json = new ObjectMapper();
    private final MockHttpSession session = new MockHttpSession();
    private MockMvc mvc;
    private MockRestServiceServer upstream;
    private String nonce;

    @BeforeEach
    void setup() {
        var builder = RestClient.builder();
        upstream = MockRestServiceServer.bindTo(builder).build();
        var oauth = new OpenAiChatGptOAuth(UUID.randomUUID(), builder.build(), token ->
                Jwt.withTokenValue(token).header("alg", "RS256").issuer(ISSUER).audience(List.of(CLIENT))
                        .subject("chatgpt-user").claim("nonce", nonce).claim("email", "test@example.invalid")
                        .expiresAt(Instant.now().plusSeconds(120)).build());
        mvc = MockMvcBuilders.standaloneSetup(new AgentConnectionController(oauth), new AgentController(new ChatGptPlanProvider(oauth,
                new OpenAiResponses(builder.build())), new AgentQuota(0, 0), null, new com.fasterxml.jackson.databind.ObjectMapper()))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
    }

    @Test
    void pastedRedirectConnectsOnlyTheCurrentOnnoSessionAndCannotBeReplayed() throws Exception {
        String callback = begin();
        upstream.expect(requestTo(ISSUER + "/api/accounts/oauth/token")).andExpect(method(HttpMethod.POST))
                .andExpect(content().string(containsString("code=example-code")))
                .andExpect(content().string(containsString("code_verifier=")))
                .andExpect(content().string(containsString("redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback")))
                .andRespond(withSuccess("""
                        {"access_token":"access","refresh_token":"refresh","id_token":"id","token_type":"Bearer",
                         "expires_in":3600,"scope":"openid chatgpt.tokens.use.direct"}
                        """, MediaType.APPLICATION_JSON));

        mvc.perform(finish(new MockHttpSession(), "alice", callback)).andExpect(status().isConflict());
        mvc.perform(finish(session, "bob", callback)).andExpect(status().isConflict());
        mvc.perform(finish(session, "alice", callback.substring("http://".length())))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.ready").value(true)).andExpect(jsonPath("$.email").value("test@example.invalid"))
                .andExpect(jsonPath("$.authentication").value("sign-in")).andExpect(jsonPath("$.provider").value("ChatGPT"))
                .andExpect(jsonPath("$.redirectUri").value("http://127.0.0.1:1455/auth/callback"))
                .andExpect(jsonPath("$.accessToken").doesNotExist()).andExpect(jsonPath("$.refreshToken").doesNotExist());
        mvc.perform(finish(session, "alice", callback)).andExpect(status().isConflict());
        mvc.perform(get(API + "/status").session(session).principal(() -> "bob")).andExpect(jsonPath("$.ready").value(false));
        mvc.perform(get(API + "/status").session(session).principal(() -> "alice")).andExpect(jsonPath("$.ready").value(true));
        upstream.verify();
        upstream.reset();
        mvc.perform(delete(API + "/connection").session(session).principal(() -> "bob")).andExpect(status().isNoContent());
        expectDiscovery(ISSUER + "/revoke");
        upstream.expect(requestTo(ISSUER + "/revoke")).andExpect(method(HttpMethod.POST))
                .andExpect(content().string(containsString("token=refresh")))
                .andExpect(content().string(containsString("token_type_hint=refresh_token")))
                .andExpect(content().string(containsString("client_id=" + CLIENT)))
                .andRespond(withSuccess());
        mvc.perform(delete(API + "/connection").session(session).principal(() -> "alice")).andExpect(status().isNoContent());
        mvc.perform(get(API + "/status").session(session).principal(() -> "alice")).andExpect(jsonPath("$.ready").value(false));
        upstream.verify();
    }

    @Test
    void staleStateAndWrongDestinationAreRejectedBeforeTheExchange() throws Exception {
        String older = begin();
        String latest = begin();
        mvc.perform(finish(session, "alice", older)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("agent.error.state"));
        mvc.perform(finish(session, "alice", latest.replace("127.0.0.1:1455", "127.0.0.1:8080")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("agent.error.url"));
        mvc.perform(get(API + "/status")).andExpect(status().isUnauthorized());
        upstream.verify();
    }

    @Test
    void conversationsSeparateMessagesAndFailedRepliesDoNotChangeHistory() throws Exception {
        connectForChat(3600);
        String first = newConversation();
        String second = newConversation();
        expectModels("access");
        expectReply("access", "first question", "first answer");
        // The models are listed once, not before every message.
        expectReply("access", "second question", "second answer");
        upstream.expect(requestTo(OpenAiResponses.RESOURCE + "/responses"))
                .andRespond(withSuccess("""
                        data: {"type":"response.failed"}

                        """, MediaType.TEXT_EVENT_STREAM));

        message(first, "first question").andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("first question"))
                .andExpect(jsonPath("$.messages[1].text").value("first answer"));
        message(second, "second question").andExpect(status().isOk())
                .andExpect(jsonPath("$.messages[0].text").value("second question"))
                .andExpect(jsonPath("$.messages[1].text").value("second answer"));
        message(first, "try this").andExpect(status().isBadGateway());
        mvc.perform(get(API + "/conversations/" + first).session(session).principal(() -> "alice"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.messages.length()").value(2));
        mvc.perform(get(API + "/conversations/" + first).session(session).principal(() -> "bob"))
                .andExpect(status().isNotFound());
        upstream.verify();
    }

    @Test
    void expiringTokenIsRefreshedBeforeSendingTheNextMessage() throws Exception {
        connectForChat(1);
        String id = newConversation();
        upstream.expect(requestTo(ISSUER + "/api/accounts/oauth/token")).andExpect(method(HttpMethod.POST))
                .andExpect(content().string(containsString("grant_type=refresh_token")))
                .andExpect(content().string(containsString("refresh_token=refresh")))
                .andRespond(withSuccess("""
                        {"access_token":"new-access","refresh_token":"new-refresh","token_type":"Bearer","expires_in":3600}
                        """, MediaType.APPLICATION_JSON));
        expectModels("new-access");
        expectReply("new-access", "hello", "hello back");
        message(id, "hello").andExpect(status().isOk()).andExpect(jsonPath("$.messages[1].text").value("hello back"));
        upstream.verify();
    }

    @Test
    void exposesVisibleModelsAndSendsTheSelectedModelAndMode() throws Exception {
        connectForChat(3600);
        String id = newConversation();
        String catalogue = """
                {"models":[{"slug":"pick-me","display_name":"Picked model","visibility":"list",
                            "supported_reasoning_levels":[{"effort":"medium"},{"effort":"high"}],"default_reasoning_level":"medium"},
                           {"slug":"hidden","visibility":"none"}]}
                """;
        upstream.expect(requestTo(OpenAiResponses.RESOURCE + "/models"))
                .andRespond(withSuccess(catalogue, MediaType.APPLICATION_JSON));
        upstream.expect(requestTo(OpenAiResponses.RESOURCE + "/responses"))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.model").value("pick-me"))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.instructions")
                        .value(containsString("Propose a plan")))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.reasoning.effort").value("high"))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.include[0]").value("reasoning.encrypted_content"))
                .andRespond(withSuccess("""
                        data: {"type":"response.output_text.delta","delta":"A plan"}

                        data: {"type":"response.completed"}

                        """, MediaType.TEXT_EVENT_STREAM));

        mvc.perform(get(API + "/models").session(session).principal(() -> "alice"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rows.length()").value(1))
                .andExpect(jsonPath("$.rows[0].label").value("Picked model"))
                .andExpect(jsonPath("$.rows[0].defaultEffort").value("medium"))
                .andExpect(jsonPath("$.rows[0].efforts[1]").value("high"));
        mvc.perform(post(API + "/conversations/" + id + "/messages").session(session).principal(() -> "alice")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"text":"Help","model":"pick-me","mode":"plan","effort":"high"}
                                """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.messages[1].text").value("A plan"));
        upstream.verify();
    }

    @Test
    void firstMessageCreatesHistoryOnlyAfterSuccessAndOwnerCanDeleteIt() throws Exception {
        connectForChat(3600);
        expectModels("access");
        upstream.expect(requestTo(OpenAiResponses.RESOURCE + "/responses"))
                .andRespond(withSuccess("""
                        data: {"type":"response.failed"}

                        """, MediaType.TEXT_EVENT_STREAM));
        expectReply("access", "first question", "first answer");

        var send = post(API + "/conversations/messages").session(session).principal(() -> "alice")
                .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"first question\"}");
        mvc.perform(send).andExpect(status().isBadGateway());
        mvc.perform(get(API + "/conversations").session(session).principal(() -> "alice"))
                .andExpect(jsonPath("$.rows.length()").value(0));
        var response = mvc.perform(send).andExpect(status().isOk())
                .andExpect(jsonPath("$.messages[1].text").value("first answer"))
                .andReturn().getResponse().getContentAsString();
        String path = API + "/conversations/" + json.readTree(response).path("id").asText();
        mvc.perform(delete(path).session(session).principal(() -> "bob")).andExpect(status().isNotFound());
        mvc.perform(delete(path).session(session).principal(() -> "alice")).andExpect(status().isNoContent());
        mvc.perform(get(path).session(session).principal(() -> "alice")).andExpect(status().isNotFound());
        mvc.perform(get(API + "/conversations").session(session).principal(() -> "alice"))
                .andExpect(jsonPath("$.rows.length()").value(0));
        upstream.verify();
    }

    private void expectDiscovery(String endpoint) {
        upstream.expect(requestTo(ISSUER + "/.well-known/openid-configuration"))
                .andRespond(withSuccess("""
                        {"issuer":"%s","revocation_endpoint":"%s"}
                        """.formatted(ISSUER, endpoint), MediaType.APPLICATION_JSON));
    }

    @Test
    void untrustedRevocationEndpointStillClearsLocalConnectionAndReportsWarning() throws Exception {
        connectForChat(3600);
        expectDiscovery("https://example.invalid/revoke");
        mvc.perform(delete(API + "/connection").session(session).principal(() -> "alice"))
                .andExpect(status().isBadGateway()).andExpect(jsonPath("$.code").value("agent.error.revocation"));
        mvc.perform(get(API + "/status").session(session).principal(() -> "alice")).andExpect(jsonPath("$.ready").value(false));
        upstream.verify();
    }

    private void connectForChat(int expiry) throws Exception {
        String callback = begin();
        upstream.expect(requestTo(ISSUER + "/api/accounts/oauth/token"))
                .andRespond(withSuccess("""
                        {"access_token":"access","refresh_token":"refresh","id_token":"id","token_type":"Bearer",
                         "expires_in":%s,"scope":"openid chatgpt.tokens.use.direct"}
                        """.formatted(expiry), MediaType.APPLICATION_JSON));
        mvc.perform(finish(session, "alice", callback)).andExpect(status().isOk());
        upstream.reset();
    }

    private String newConversation() throws Exception {
        var result = mvc.perform(post(API + "/conversations").session(session).principal(() -> "alice"))
                .andExpect(status().isOk()).andReturn();
        return json.readTree(result.getResponse().getContentAsString()).path("id").asText();
    }

    private org.springframework.test.web.servlet.ResultActions message(String id, String text) throws Exception {
        return mvc.perform(post(API + "/conversations/" + id + "/messages").session(session).principal(() -> "alice")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("text", text))));
    }

    private void expectModels(String token) {
        upstream.expect(requestTo(OpenAiResponses.RESOURCE + "/models"))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.header("Authorization", "Bearer " + token))
                .andRespond(withSuccess("""
                        {"models":[{"slug":"fallback","visibility":"list"},{"slug":"gpt-6.2-sol","visibility":"list"}]}
                        """, MediaType.APPLICATION_JSON));
    }

    private void expectReply(String token, String prompt, String reply) {
        upstream.expect(requestTo(OpenAiResponses.RESOURCE + "/responses"))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.header("Authorization", "Bearer " + token))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.input[0].content").value(prompt))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.input.length()").value(1))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.stream").value(true))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.store").value(false))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.max_output_tokens").doesNotExist())
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath("$.model").value("gpt-6.2-sol"))
                .andRespond(withSuccess("""
                        data: {"type":"response.output_text.delta","delta":"%s"}

                        data: {"type":"response.completed"}

                        """.formatted(reply), MediaType.TEXT_EVENT_STREAM));
    }

    private String begin() throws Exception {
        String response = mvc.perform(post(API + "/connection/attempt").session(session).principal(() -> "alice"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var query = UriComponentsBuilder.fromUriString(json.readTree(response).path("authorizeUrl").asText())
                .build(true).getQueryParams();
        nonce = query.getFirst("nonce");
        return "http://127.0.0.1:1455/auth/callback?code=example-code&state=" + query.getFirst("state") + "&client_id=" + CLIENT;
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder finish(
            MockHttpSession target, String user, String callback) throws Exception {
        return post(API + "/connection/callback").session(target).principal(() -> user)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("url", callback)));
    }
}
