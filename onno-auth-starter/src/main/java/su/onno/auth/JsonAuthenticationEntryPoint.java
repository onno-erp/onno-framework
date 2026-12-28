package su.onno.auth;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import su.onno.error.http.OnnoProblems;

import java.io.IOException;

/**
 * Answers unauthenticated requests with a {@code 401} problem body instead of a redirect, so the
 * SPA's {@code /api/auth/me} heartbeat can detect an expired session uniformly across every auth
 * mode. In OIDC mode the browser still reaches the Keycloak login by navigating to the
 * authorization endpoint directly — this entry point only governs the {@code /api/**} surface.
 *
 * <p>A bearer-token chain passes its standard challenge, which sets {@code WWW-Authenticate} and the
 * status (RFC 6750: 400 for a malformed request, 401 for a missing, invalid or expired token); the body
 * is the same problem, without the token error's description.</p>
 */
class JsonAuthenticationEntryPoint implements AuthenticationEntryPoint {

    private final AuthenticationEntryPoint challenge;

    JsonAuthenticationEntryPoint() {
        this(null);
    }

    JsonAuthenticationEntryPoint(AuthenticationEntryPoint challenge) {
        this.challenge = challenge;
    }

    @Override
    public void commence(HttpServletRequest request,
                         HttpServletResponse response,
                         AuthenticationException authException) throws IOException, ServletException {
        int status = HttpServletResponse.SC_UNAUTHORIZED;
        if (challenge != null) {
            challenge.commence(request, response, authException);
            status = response.getStatus();
        }
        if (status == HttpServletResponse.SC_BAD_REQUEST) {
            OnnoProblems.write(response, status, "invalid_request", null);
        } else if (status == HttpServletResponse.SC_FORBIDDEN) {
            OnnoProblems.write(response, status, "access_denied", "Access denied");
        } else {
            OnnoProblems.write(response, HttpServletResponse.SC_UNAUTHORIZED, "unauthenticated",
                    "Authentication is required");
        }
    }
}
