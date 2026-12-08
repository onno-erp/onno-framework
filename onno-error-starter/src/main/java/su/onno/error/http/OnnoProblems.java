package su.onno.error.http;

import java.io.IOException;
import java.net.URI;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.converter.json.ProblemDetailJacksonMixin;

/** The one error body (RFC 9457) for the MVC exception boundary and for filters that run before MVC. */
public final class OnnoProblems {

    /** The public detail of a failure whose real message stays in the server log. */
    public static final String UNEXPECTED = "An unexpected server error occurred";

    private static final ObjectMapper JSON = new ObjectMapper()
            .addMixIn(ProblemDetail.class, ProblemDetailJacksonMixin.class);

    private OnnoProblems() {
    }

    /**
     * A problem with a stable {@code code} extension and {@code type} {@code urn:onno:error:<code>}.
     * {@code message} becomes the public {@code detail}; pass {@code null} when there is nothing
     * safe to say, and the detail falls back to the status title ({@link #UNEXPECTED} for a 500).
     */
    public static ProblemDetail create(HttpStatusCode status, String code, String message) {
        HttpStatus known = HttpStatus.resolve(status.value());
        String title = known == null ? "Request failed" : known.getReasonPhrase();
        String detail = message != null && !message.isBlank() ? message
                : status.value() == 500 ? UNEXPECTED : title;
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setTitle(title);
        body.setInstance(URI.create("urn:uuid:" + UUID.randomUUID()));
        body.setType(URI.create("urn:onno:error:" + code));
        body.setProperty("code", code);
        return body;
    }

    /** Write a filter failure (authentication, CSRF, session guards) with the same body as MVC. */
    public static void write(HttpServletResponse response, int status, String code, String message) throws IOException {
        ProblemDetail body = create(HttpStatusCode.valueOf(status), code, message);
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        JSON.writeValue(response.getOutputStream(), body);
    }
}
