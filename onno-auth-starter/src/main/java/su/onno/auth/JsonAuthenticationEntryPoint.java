package su.onno.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;

import java.io.IOException;

/**
 * Answers unauthenticated requests with a {@code 401} + JSON body instead of a redirect, so the
 * SPA's {@code /api/auth/me} heartbeat can detect an expired session uniformly across every auth
 * mode. In OIDC mode the browser still reaches the Keycloak login by navigating to the
 * authorization endpoint directly — this entry point only governs the {@code /api/**} surface.
 */
class JsonAuthenticationEntryPoint implements AuthenticationEntryPoint {

    @Override
    public void commence(HttpServletRequest request,
                         HttpServletResponse response,
                         AuthenticationException authException) throws IOException {
        AuthProblems.write(response, HttpStatus.UNAUTHORIZED, "unauthenticated", "Sign in to continue.");
    }
}
