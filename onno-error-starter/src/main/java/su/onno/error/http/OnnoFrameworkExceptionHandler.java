package su.onno.error.http;

import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.DisconnectedClientHelper;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import su.onno.error.OnnoException;
import su.onno.query.Cursor;

/**
 * The remaining failures of the framework's own controllers ({@code su.onno..}): a
 * {@code ResponseStatusException}, MVC binding/JSON/method errors, legacy
 * {@code IllegalArgumentException}/{@code SecurityException} refusals and anything unexpected, all
 * as the same RFC 9457 problem as {@link OnnoExceptionHandler}.
 *
 * <p>Scoped by package on purpose: an application controller keeps Spring's own error handling, so
 * its {@code @PreAuthorize} denials still reach Spring Security and its other exceptions are not
 * rewritten.</p>
 *
 * <p>It runs ahead of Boot's {@code spring.mvc.problemdetails} handler (order 0), which would
 * otherwise answer the framework's {@code ResponseStatusException}s and MVC errors in Boot's own
 * shape. Because of that it also answers typed failures of framework controllers itself, through
 * the {@link OnnoExceptionHandler} bean, so they read the same as everywhere else.</p>
 */
@RestControllerAdvice(basePackages = "su.onno")
@Order(OnnoFrameworkExceptionHandler.ORDER)
public class OnnoFrameworkExceptionHandler extends ResponseEntityExceptionHandler {

    /** Ahead of Boot's problem-details handler ({@code @Order(0)}); it only ever sees {@code su.onno} controllers. */
    public static final int ORDER = -1;

    private static final Logger log = LoggerFactory.getLogger(OnnoFrameworkExceptionHandler.class);

    private static final DisconnectedClientHelper DISCONNECTED =
            new DisconnectedClientHelper(OnnoFrameworkExceptionHandler.class.getName());

    private final OnnoExceptionHandler domain;

    public OnnoFrameworkExceptionHandler(OnnoExceptionHandler domain) {
        this.domain = domain;
    }

    @ExceptionHandler(OnnoException.class)
    public ProblemDetail domain(OnnoException exception) {
        return domain.domain(exception);
    }

    @ExceptionHandler(Cursor.ScopeMismatchException.class)
    public ProblemDetail cursor() {
        return domain.cursor();
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Object> status(ResponseStatusException exception) {
        // Controllers write their reasons for the user (e.g. "Gmail did not answer; try again" on a
        // 502); only a 500's reason may carry internals.
        String reason = exception.getStatusCode().value() == 500 ? null : exception.getReason();
        ProblemDetail body = OnnoProblems.create(exception.getStatusCode(), "http_error", reason);
        if (exception.getStatusCode().value() == 500) {
            log.error("Framework request failed {}", body.getInstance(), exception);
        }
        return new ResponseEntity<>(body, exception.getHeaders(), exception.getStatusCode());
    }

    @ExceptionHandler(OptimisticLockingFailureException.class)
    public ProblemDetail optimisticLock() {
        return OnnoProblems.create(HttpStatus.CONFLICT, "optimistic_lock",
                "The record was changed by another transaction; reload and try again");
    }

    /**
     * Extension contracts that predate {@link OnnoException} still refuse input with
     * {@code IllegalArgumentException} and expect its message to reach the user. Framework code
     * throws {@code InvalidRequestException}, or {@code FrameworkException} for a programming error.
     */
    @ExceptionHandler(IllegalArgumentException.class)
    public ProblemDetail invalid(IllegalArgumentException exception) {
        log.debug("Framework request refused as invalid", exception);
        return OnnoProblems.create(HttpStatus.BAD_REQUEST, "invalid_request", exception.getMessage());
    }

    @ExceptionHandler(SecurityException.class)
    public ProblemDetail denied(SecurityException exception) {
        log.debug("Framework request refused as forbidden", exception);
        return OnnoProblems.create(HttpStatus.FORBIDDEN, "access_denied", "Access denied");
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Object> unexpected(Exception exception, HttpServletResponse response) {
        // A client that went away mid-download or mid-stream is not a server failure, and its
        // response cannot take a body any more.
        if (DISCONNECTED.checkAndLogClientDisconnectedException(exception)) {
            return null;
        }
        // Spring Data and reflective adapters may wrap a callback's business rejection: keep its
        // category without exposing messages of arbitrary infrastructure causes.
        ProblemDetail body = null;
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable cause = exception.getCause(); cause != null && seen.add(cause) && body == null;
                cause = cause.getCause()) {
            if (cause instanceof OnnoException onno) body = domain.domain(onno);
            else if (cause instanceof OptimisticLockingFailureException) body = optimisticLock();
        }
        if (body == null) {
            body = OnnoProblems.create(HttpStatus.INTERNAL_SERVER_ERROR, "internal_error", null);
            log.error("Framework request failed {}", body.getInstance(), exception);
        }
        if (response.isCommitted()) {
            // A streamed answer failed after its first bytes: the status is already sent.
            log.debug("Framework request failed after the response was committed", exception);
            return null;
        }
        return ResponseEntity.status(body.getStatus()).body(body);
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(MethodArgumentNotValidException exception,
            HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        ProblemDetail body = OnnoProblems.create(status, "validation", "Request validation failed");
        Map<String, List<String>> fields = new LinkedHashMap<>();
        exception.getBindingResult().getFieldErrors().forEach(error -> fields
                .computeIfAbsent(error.getField(), ignored -> new ArrayList<>())
                .add(error.getDefaultMessage() == null ? "Invalid value" : error.getDefaultMessage()));
        body.setProperty("fieldErrors", fields);
        body.setProperty("formErrors", exception.getBindingResult().getGlobalErrors().stream()
                .map(error -> error.getDefaultMessage() == null ? "Invalid request" : error.getDefaultMessage())
                .toList());
        return handleExceptionInternal(exception, body, headers, status, request);
    }

    @Override
    protected ResponseEntity<Object> handleExceptionInternal(Exception exception, Object body,
            HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        // Binding, JSON, method/media-type and routing errors use the same schema. Keep standard
        // response headers (Allow, Accept, …) and never echo rejected values or causes.
        if (!(body instanceof ProblemDetail problem && problem.getProperties() != null
                && problem.getProperties().containsKey("code"))) {
            body = OnnoProblems.create(status, "http_error", null);
        }
        return super.handleExceptionInternal(exception, body, headers, status, request);
    }
}
