package su.onno.types;

import org.jdbi.v3.core.argument.Argument;

import java.sql.Types;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;

/** Time for framework infrastructure. Plain SQL TIMESTAMP columns store UTC calendar fields. */
public final class InfrastructureTime {
    public static final Clock SYSTEM_CLOCK = Clock.systemUTC();

    private InfrastructureTime() {}

    /** Match the microsecond precision shared by PostgreSQL and H2 timestamps. */
    public static Instant now(Clock clock) {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    /** Bind as a JDBC LocalDateTime to avoid applying either the JVM or the SQL session zone. */
    public static LocalDateTime toStorage(Instant value) {
        return value == null ? null : LocalDateTime.ofInstant(value.truncatedTo(ChronoUnit.MICROS), ZoneOffset.UTC);
    }

    /** Read a plain SQL TIMESTAMP as a JDBC LocalDateTime before applying this conversion. */
    public static Instant fromStorage(LocalDateTime value) {
        return value == null ? null : value.toInstant(ZoneOffset.UTC);
    }

    /** JDBI's default LocalDateTime binder passes through the JVM zone via java.sql.Timestamp. */
    public static Argument bind(Instant value) {
        LocalDateTime storage = toStorage(value);
        return (position, statement, context) -> statement.setObject(position, storage, Types.TIMESTAMP);
    }
}
