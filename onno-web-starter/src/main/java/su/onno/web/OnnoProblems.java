package su.onno.web;

import java.net.URI;
import java.io.IOException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.converter.json.ProblemDetailJacksonMixin;

/** Shared error body factory for MVC advice and filters that run before MVC. */
public final class OnnoProblems {
    private static final ObjectMapper JSON = new ObjectMapper()
            .addMixIn(ProblemDetail.class, ProblemDetailJacksonMixin.class);
    private OnnoProblems() {}

    public static ProblemDetail create(HttpStatusCode status, String code, String message) {
        HttpStatus known = HttpStatus.resolve(status.value());
        String title = known == null ? "Request failed" : known.getReasonPhrase();
        String detail = status.is5xxServerError() ? "An unexpected server error occurred"
                : message == null || message.isBlank() ? title : message;
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setTitle(title);
        body.setInstance(URI.create("urn:uuid:" + java.util.UUID.randomUUID()));
        body.setType(URI.create("urn:onno:error:" + code));
        body.setProperty("code", code);
        return body;
    }

    /** Write an API filter failure using the same body as the MVC exception boundary. */
    public static void write(HttpServletResponse response, int status, String code, String message) throws IOException {
        ProblemDetail body = create(HttpStatusCode.valueOf(status), code, message);
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        JSON.writeValue(response.getOutputStream(), body);
    }
}
