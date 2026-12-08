package su.onno.auth;

import java.io.IOException;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.access.AccessDeniedHandlerImpl;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import su.onno.error.http.OnnoProblems;

/** Keeps API access and CSRF refusals in the same problem contract as MVC. */
final class JsonAccessDeniedHandler implements AccessDeniedHandler {
    private final AntPathRequestMatcher api = new AntPathRequestMatcher("/api/**");
    private final AccessDeniedHandler fallback = new AccessDeniedHandlerImpl();
    @Override public void handle(HttpServletRequest request, HttpServletResponse response,
                                 AccessDeniedException exception) throws IOException, ServletException {
        if (api.matches(request)) {
            OnnoProblems.write(response, 403, "access_denied", "Access denied");
        } else {
            fallback.handle(request, response, exception);
        }
    }
}
