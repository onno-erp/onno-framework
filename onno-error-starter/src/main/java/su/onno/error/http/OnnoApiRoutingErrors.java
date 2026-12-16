package su.onno.error.http;

import java.io.IOException;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.ErrorResponse;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerExceptionResolver;
import org.springframework.web.servlet.ModelAndView;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * A request under {@code /api/} that no controller took: an unknown route (404), a method the
 * route does not support (405, with {@code Allow}) or a body type it does not consume (415, with
 * {@code Accept}). The API's URL space answers these with the same problem as its controllers,
 * whatever {@code server.error.*} or {@code spring.mvc.problemdetails} say.
 *
 * <p>A resolver rather than an advice, placed first in Spring MVC's chain: for anything else (another
 * path, or a failure once a controller was chosen) it declines, and every advice of the application,
 * Boot's included, resolves the failure exactly as before.</p>
 */
public class OnnoApiRoutingErrors implements HandlerExceptionResolver {

    private static final String API = "/api/";

    @Override
    public ModelAndView resolveException(HttpServletRequest request, HttpServletResponse response,
            Object handler, Exception exception) {
        if (handler instanceof HandlerMethod || !isApiPath(request) || !unmatched(exception)
                || !(exception instanceof ErrorResponse error) || response.isCommitted()) {
            return null;
        }
        try {
            error.getHeaders().forEach((name, values) -> values.forEach(value -> response.addHeader(name, value)));
            OnnoProblems.write(response, error.getStatusCode().value(), "http_error", null);
            return new ModelAndView();
        } catch (IOException failed) {
            return null; // the client is gone; let Spring finish the exchange
        }
    }

    private static boolean unmatched(Exception exception) {
        return exception instanceof NoResourceFoundException || exception instanceof NoHandlerFoundException
                || exception instanceof HttpRequestMethodNotSupportedException
                || exception instanceof HttpMediaTypeNotSupportedException;
    }

    private static boolean isApiPath(HttpServletRequest request) {
        return request.getRequestURI().substring(request.getContextPath().length()).startsWith(API);
    }
}
