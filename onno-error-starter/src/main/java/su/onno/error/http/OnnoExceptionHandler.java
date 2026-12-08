package su.onno.error.http;

import java.security.Principal;
import java.util.LinkedHashMap;
import java.util.Map;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import su.onno.command.CommandRejectedException;
import su.onno.error.InsufficientBalanceException;
import su.onno.error.OnnoException;
import su.onno.period.PeriodClosedException;
import su.onno.query.Cursor;
import su.onno.validation.ValidationException;

/**
 * Answers every {@link OnnoException} with an RFC 9457 problem, independently of
 * {@code server.error.*}. It applies application-wide, so an application controller or a public
 * intake endpoint that persists through the framework gets the same contract; framework-only
 * fallbacks (unexpected failures, {@code ResponseStatusException}, MVC binding errors) live in
 * {@link OnnoFrameworkExceptionHandler}, which never touches application controllers.
 *
 * <p>It runs ahead of an application advice with the default order. To answer these exceptions
 * differently, declare a bean of this type, or an advice with a higher precedence.</p>
 */
@RestControllerAdvice
@Order(OnnoExceptionHandler.ORDER)
public class OnnoExceptionHandler {

    /** Ahead of advices with the default (lowest) precedence, behind any that ask to go first. */
    public static final int ORDER = Ordered.LOWEST_PRECEDENCE - 100;

    private static final Logger log = LoggerFactory.getLogger(OnnoExceptionHandler.class);

    private final BalanceDisclosure balances;

    /** Shows no balance data ({@link BalanceDisclosure#NONE}). */
    public OnnoExceptionHandler() {
        this(BalanceDisclosure.NONE);
    }

    public OnnoExceptionHandler(BalanceDisclosure balances) {
        this.balances = balances;
    }

    @ExceptionHandler(OnnoException.class)
    public ProblemDetail domain(OnnoException exception) {
        HttpStatus status = status(exception.kind());
        boolean internal = exception.kind() == OnnoException.Kind.INTERNAL;
        ProblemDetail body = OnnoProblems.create(status, exception.code(), internal ? null : exception.getMessage());
        if (internal) {
            log.error("Framework request failed {}", body.getInstance(), exception);
        }
        if (exception instanceof ValidationException validation) {
            if (validation.getField() != null) {
                body.setProperty("field", validation.getField());
            }
            body.setProperty("fieldErrors", validation.fieldErrors());
            body.setProperty("formErrors", validation.formErrors());
        }
        if (exception instanceof CommandRejectedException rejected) {
            body.setProperty("feedback", rejected.feedback());
            body.setProperty("fieldErrors", rejected.feedback().fieldErrors());
            body.setProperty("formErrors", rejected.feedback().formErrors());
        }
        if (exception instanceof InsufficientBalanceException balance) {
            body.setProperty("register", balance.register());
            body.setProperty("resource", balance.resource());
            // The key and the shortfall reveal the register's balance: only for a caller who may read it.
            if (balances.disclose(balance, caller())) {
                body.setProperty("dimensions", balance.dimensions());
                body.setProperty("shortfall", balance.shortfall());
            }
        }
        if (exception instanceof PeriodClosedException closed) {
            Map<String, Object> period = new LinkedHashMap<>();
            period.put("scope", closed.lock().scope().toString());
            period.put("closedThrough", closed.lock().closedThrough().toString());
            period.put("operation", closed.operation().name());
            if (closed.documentDate() != null) {
                period.put("documentDate", closed.documentDate().toString());
            }
            period.forEach(body::setProperty);
        }
        return body;
    }

    @ExceptionHandler(Cursor.ScopeMismatchException.class)
    public ProblemDetail cursor() {
        return OnnoProblems.create(HttpStatus.BAD_REQUEST, "cursor_scope",
                "Cursor belongs to a different feed or access scope");
    }

    private static Principal caller() {
        return RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes request
                ? request.getRequest().getUserPrincipal()
                : null;
    }

    /** The HTTP status for a failure category. */
    public static HttpStatus status(OnnoException.Kind kind) {
        return switch (kind) {
            case INVALID_REQUEST -> HttpStatus.BAD_REQUEST;
            case NOT_FOUND -> HttpStatus.NOT_FOUND;
            case ACCESS_DENIED -> HttpStatus.FORBIDDEN;
            case UNAUTHENTICATED -> HttpStatus.UNAUTHORIZED;
            case CONFLICT -> HttpStatus.CONFLICT;
            case TOO_LARGE -> HttpStatus.PAYLOAD_TOO_LARGE;
            case REJECTED -> HttpStatus.UNPROCESSABLE_ENTITY;
            case UNSUPPORTED -> HttpStatus.NOT_IMPLEMENTED;
            case INTERNAL -> HttpStatus.INTERNAL_SERVER_ERROR;
        };
    }
}
