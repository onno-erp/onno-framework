package su.onno.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.security.web.csrf.InvalidCsrfTokenException;
import org.springframework.security.web.csrf.DefaultCsrfToken;

import static org.assertj.core.api.Assertions.assertThat;

class JsonSecurityProblemTest {
    @Test void filterFailuresUseProblemsWithoutLeakingSecurityDetails() throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/catalogs/Customers");
        request.setServletPath("/api/catalogs/Customers");
        var unauthorized = new MockHttpServletResponse();
        new JsonAuthenticationEntryPoint().commence(request, unauthorized,
                new InsufficientAuthenticationException("private authentication details"));
        assertProblem(unauthorized, 401, "unauthenticated");

        var forbidden = new MockHttpServletResponse();
        new JsonAccessDeniedHandler().handle(request, forbidden,
                new InvalidCsrfTokenException(new DefaultCsrfToken("X-CSRF", "_csrf", "secret"), "wrong"));
        assertProblem(forbidden, 403, "access_denied");
        assertThat(forbidden.getContentAsString()).doesNotContain("secret", "wrong");
    }

    private static void assertProblem(MockHttpServletResponse response, int status, String code) throws Exception {
        assertThat(response.getStatus()).isEqualTo(status);
        assertThat(response.getContentType()).startsWith("application/problem+json");
        var json = new ObjectMapper().readTree(response.getContentAsString());
        assertThat(json.get("status").asInt()).isEqualTo(status);
        assertThat(json.get("code").asText()).isEqualTo(code);
        assertThat(json.get("instance").asText()).startsWith("urn:uuid:");
        assertThat(json.get("detail").asText()).isNotBlank().doesNotContain("private");
        assertThat(json.has("properties")).isFalse();
    }
}
