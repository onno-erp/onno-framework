package su.onno.access;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Overrides the HTTP method default for the web starter's read-only guard.
 * Use false for query POSTs and session handshakes, true for callbacks that persist data via GET.
 * Normal authorization still applies.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface WebMutation {
    boolean value();
}
