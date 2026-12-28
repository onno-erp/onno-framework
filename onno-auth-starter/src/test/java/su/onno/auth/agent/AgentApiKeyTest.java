package su.onno.auth.agent;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;

import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AgentApiKeyTest {
    private MockMvc mvc;
    private MockRestServiceServer upstream;

    @Test
    void acceptsSignedInUsersOnlyWithoutRoleGrants() throws Exception {
        mvc.perform(get("/api/agent/status").principal(() -> "alice")).andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").doesNotExist());
        mvc.perform(get("/api/agent/status")).andExpect(status().isUnauthorized());
    }

    @Test
    void zeroDisablesEachLimitIndependently() {
        var unlimited = new AgentQuota(0, 0);
        var daily = new AgentQuota(0, 101);
        var minute = new AgentQuota(1, 0);
        var now = java.time.Instant.EPOCH;
        for (int i = 0; i < 101; i++) {
            unlimited.acquire("alice", now);
            daily.acquire("alice", now);
            minute.acquire("alice", now.plusSeconds(60L * i));
        }
        org.junit.jupiter.api.Assertions.assertThrows(AgentHttp.Failure.class, () -> daily.acquire("alice", now));
        org.junit.jupiter.api.Assertions.assertThrows(AgentHttp.Failure.class,
                () -> minute.acquire("alice", now.plusSeconds(6000)));
    }

    @Test
    void quotaResetsByMinuteAndUtcDayAndSeparatesUsers() {
        var quota = new AgentQuota(10, 100);
        var now = java.time.Instant.EPOCH;
        for (int minute = 0; minute < 10; minute++) {
            var time = now.plusSeconds(60L * minute);
            for (int i = 0; i < 10; i++) quota.acquire("alice", time);
            org.junit.jupiter.api.Assertions.assertThrows(AgentHttp.Failure.class, () -> quota.acquire("alice", time));
        }
        org.junit.jupiter.api.Assertions.assertThrows(AgentHttp.Failure.class,
                () -> quota.acquire("alice", now.plusSeconds(600)));
        quota.acquire("bob", now.plusSeconds(600));
        quota.acquire("alice", now.plusSeconds(86400));
    }

    @BeforeEach
    void setup() {
        var builder = RestClient.builder();
        upstream = MockRestServiceServer.bindTo(builder).build();
        var provider = new OpenAiApiKeyProvider("server-test-key", "configured-model", new OpenAiResponses(builder.build()));
        mvc = MockMvcBuilders.standaloneSetup(new AgentController(provider, new AgentQuota(0, 0), null, new com.fasterxml.jackson.databind.ObjectMapper()))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
    }

    @Test
    void anOnnoUserCanSendWithoutAChatGptConnection() throws Exception {
        mvc.perform(get("/api/agent/status").principal(() -> "alice"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.authentication").value("api-key"))
                .andExpect(jsonPath("$.ready").value(true))
                .andExpect(jsonPath("$.apiKey").doesNotExist());
        mvc.perform(get("/api/agent/models").principal(() -> "alice"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].id").value("configured-model"));
        mvc.perform(post("/api/agent/conversations/messages").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"Hello\"}"))
                .andExpect(status().isUnauthorized());

        upstream.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.header(
                        HttpHeaders.AUTHORIZATION, "Bearer server-test-key"))
                .andExpect(content().string(containsString("\"model\":\"configured-model\"")))
                .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers
                        .jsonPath("$.max_output_tokens").value(16_384))
                .andRespond(withSuccess("""
                        data: {"type":"response.output_text.delta","delta":"Hi"}

                        data: {"type":"response.completed"}

                        """, MediaType.TEXT_EVENT_STREAM));

        mvc.perform(post("/api/agent/conversations/messages").principal(() -> "alice")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Hello\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.messages[1].text").value("Hi"));
        upstream.verify();
    }

    @Test
    void aRejectedServerKeyReturnsAnAdministratorError() throws Exception {
        upstream.expect(requestTo("https://api.openai.com/v1/responses"))
                .andRespond(withStatus(HttpStatus.UNAUTHORIZED));
        mvc.perform(post("/api/agent/conversations/messages").principal(() -> "alice")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Hello\"}"))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.code").value("agent.error.apiKeyRejected"));
        upstream.verify();
    }

    @ParameterizedTest
    @CsvSource({
            "BAD_REQUEST, invalid_request_error, 502, agent.error.invalidRequest",
            "FORBIDDEN, insufficient_permissions, 502, agent.error.forbidden",
            "NOT_FOUND, model_not_found, 502, agent.error.modelAccess",
            "TOO_MANY_REQUESTS, credit_balance_exhausted, 429, agent.error.quota",
            "TOO_MANY_REQUESTS, rate_limit_exceeded, 429, agent.error.rate"
    })
    void reportsTheFailureCategoryWithoutExposingTheUpstreamBody(HttpStatus upstreamStatus, String code,
                                                                int onnoStatus, String message) throws Exception {
        upstream.expect(requestTo("https://api.openai.com/v1/responses"))
                .andRespond(withStatus(upstreamStatus).contentType(MediaType.APPLICATION_JSON)
                        .body("""
                                {"error":{"code":"%s","message":"Private upstream detail"}}
                                """.formatted(code)));

        mvc.perform(post("/api/agent/conversations/messages").principal(() -> "alice")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Hello\"}"))
                .andExpect(status().is(onnoStatus))
                .andExpect(jsonPath("$.code").value(message))
                .andExpect(jsonPath("$.error").doesNotExist());
        upstream.verify();
    }

    @Test
    void reportsWhenAStreamStopsAtTheOutputLimit() throws Exception {
        upstream.expect(requestTo("https://api.openai.com/v1/responses"))
                .andRespond(withSuccess("""
                        data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}

                        """, MediaType.TEXT_EVENT_STREAM));

        mvc.perform(post("/api/agent/conversations/messages").principal(() -> "alice")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"text\":\"Hello\"}"))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.code").value("agent.error.outputLimit"));
        upstream.verify();
    }
}
