package su.onno.web;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.slf4j.LoggerFactory;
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
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

import su.onno.error.OnnoException;
import su.onno.error.InsufficientBalanceException;
import su.onno.query.Cursor;
import su.onno.command.CommandRejectedException;
import su.onno.period.PeriodClosedException;
import su.onno.service.ServiceException;
import su.onno.validation.ValidationException;

/** One RFC 9457 boundary for framework MVC failures, independent of server.error settings. */
@RestControllerAdvice
public class OnnoExceptionHandler extends ResponseEntityExceptionHandler {
    @ExceptionHandler(OnnoException.class)
    public ProblemDetail domain(OnnoException exception) {
        HttpStatus status = switch (exception.kind()) {
            case INVALID_REQUEST -> HttpStatus.BAD_REQUEST;
            case NOT_FOUND -> HttpStatus.NOT_FOUND;
            case ACCESS_DENIED -> HttpStatus.FORBIDDEN;
            case UNAUTHENTICATED -> HttpStatus.UNAUTHORIZED;
            case CONFLICT -> HttpStatus.CONFLICT;
            case REJECTED -> HttpStatus.UNPROCESSABLE_ENTITY;
            case UNSUPPORTED -> HttpStatus.NOT_IMPLEMENTED;
            case INTERNAL -> HttpStatus.INTERNAL_SERVER_ERROR;
        };
        ProblemDetail body = OnnoProblems.create(status, exception.code(), exception.getMessage());
        if (exception.kind() == OnnoException.Kind.INTERNAL) logFailure(exception, body);
        if (exception instanceof InsufficientBalanceException balance) {
            body.setProperty("register", balance.register());
            body.setProperty("dimensions", balance.dimensions());
            body.setProperty("resource", balance.resource());
            body.setProperty("shortfall", balance.shortfall());
        }
        return body;
    }

    @ExceptionHandler(ValidationException.class)
    public ProblemDetail validation(ValidationException exception) {
        ProblemDetail body = OnnoProblems.create(HttpStatus.BAD_REQUEST, "validation", exception.getMessage());
        body.setProperty("fieldErrors", exception.fieldErrors());
        body.setProperty("formErrors", exception.formErrors());
        return body;
    }

    @ExceptionHandler(ServiceException.class)
    public ProblemDetail service(ServiceException exception) {
        return OnnoProblems.create(HttpStatusCode.valueOf(exception.status().code()), "service_error", exception.getMessage());
    }

    @ExceptionHandler(CommandRejectedException.class)
    public ProblemDetail command(CommandRejectedException exception) {
        var feedback = exception.feedback();
        ProblemDetail body = OnnoProblems.create(HttpStatus.UNPROCESSABLE_ENTITY, "command_rejected", feedback.message());
        body.setProperty("feedback", feedback);
        body.setProperty("fieldErrors", feedback.fieldErrors());
        body.setProperty("formErrors", feedback.formErrors());
        return body;
    }

    @ExceptionHandler(PeriodClosedException.class)
    public ProblemDetail period(PeriodClosedException exception) {
        ProblemDetail body = OnnoProblems.create(HttpStatus.CONFLICT, "period-closed", exception.getMessage());
        body.setProperty("scope", exception.lock().scope().toString());
        body.setProperty("closedThrough", exception.lock().closedThrough().toString());
        body.setProperty("operation", exception.operation().name());
        if (exception.documentDate() != null) {
            body.setProperty("documentDate", exception.documentDate().toString());
        }
        return body;
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Object> status(ResponseStatusException exception) {
        return new ResponseEntity<>(OnnoProblems.create(exception.getStatusCode(), "http_error", exception.getReason()),
                exception.getHeaders(), exception.getStatusCode());
    }

    @ExceptionHandler(Cursor.ScopeMismatchException.class)
    public ProblemDetail cursor() {
        return OnnoProblems.create(HttpStatus.BAD_REQUEST, "cursor_scope", "Cursor belongs to a different feed or access scope");
    }

    @ExceptionHandler(su.onno.spring.PostedDocumentDeletionException.class)
    public ProblemDetail postedDocument(su.onno.spring.PostedDocumentDeletionException exception) {
        return OnnoProblems.create(HttpStatus.CONFLICT, "document_state", exception.getMessage());
    }

    @ExceptionHandler(OptimisticLockingFailureException.class)
    public ProblemDetail optimisticLock() {
        return OnnoProblems.create(HttpStatus.CONFLICT, "optimistic_lock", "The record was changed by another transaction; reload and try again");
    }

    // Legacy extension contracts still use these types for rejected input. Internal state failures
    // deliberately do not map to 409: business conflicts must use ConflictException.
    @ExceptionHandler(IllegalArgumentException.class)
    public ProblemDetail invalid(IllegalArgumentException exception) {
        return OnnoProblems.create(HttpStatus.BAD_REQUEST, "invalid_request", exception.getMessage());
    }

    @ExceptionHandler(SecurityException.class)
    public ProblemDetail denied() {
        return OnnoProblems.create(HttpStatus.FORBIDDEN, "access_denied", "Access denied");
    }

    @ExceptionHandler(Exception.class)
    public ProblemDetail unexpected(Exception exception) {
        // Spring Data and reflective adapters may wrap a callback's business rejection. Preserve
        // known domain categories without exposing messages from arbitrary infrastructure causes.
        java.util.Set<Throwable> seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        for (Throwable cause = exception.getCause(); cause != null && seen.add(cause); cause = cause.getCause()) {
            if (cause instanceof ValidationException validation) return validation(validation);
            if (cause instanceof ServiceException service) return service(service);
            if (cause instanceof PeriodClosedException period) return period(period);
            if (cause instanceof OnnoException domain) return domain(domain);
            if (cause instanceof OptimisticLockingFailureException) return optimisticLock();
        }
        ProblemDetail body = OnnoProblems.create(HttpStatus.INTERNAL_SERVER_ERROR, "internal_error", null);
        logFailure(exception, body);
        return body;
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
                .map(error -> error.getDefaultMessage() == null ? "Invalid request" : error.getDefaultMessage()).toList());
        return handleExceptionInternal(exception, body, headers, status, request);
    }

    @Override
    protected ResponseEntity<Object> handleExceptionInternal(Exception exception, Object body,
            HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        // MVC binding, JSON, method/media-type and routing errors use the same schema. Keep
        // standard response headers (Allow, Accept, etc.) and never expose rejected values/causes.
        if (!(body instanceof ProblemDetail problem && problem.getProperties() != null
                && problem.getProperties().containsKey("code"))) {
            body = OnnoProblems.create(status, "http_error", null);
        }
        return super.handleExceptionInternal(exception, body, headers, status, request);
    }

    private static void logFailure(Exception exception, ProblemDetail body) {
        LoggerFactory.getLogger(OnnoExceptionHandler.class).error("Unhandled framework request failure {}", body.getInstance(), exception);
    }
}
