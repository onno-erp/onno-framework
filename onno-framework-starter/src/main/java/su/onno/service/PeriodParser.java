package su.onno.service;

import org.jdbi.v3.core.statement.SqlStatement;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;

/** Local wall-clock bounds for headless reads. The lower bound is always inclusive. */
public final class PeriodParser {
    private PeriodParser() {}

    enum End { INCLUSIVE, EXCLUSIVE }

    record Upper(End end, LocalDateTime bound) {
        String operator() {
            return end == End.INCLUSIVE ? "<=" : "<";
        }
    }

    record Period(LocalDateTime from, Upper to) {
        void appendTo(StringBuilder sql, String column) {
            if (from != null) sql.append(" AND ").append(column).append(" >= :from");
            if (to != null) sql.append(" AND ").append(column).append(' ').append(to.operator()).append(" :to");
        }

        void bind(SqlStatement<?> query) {
            if (from != null) SqlBind.value(query, "from", from);
            if (to != null) SqlBind.value(query, "to", to.bound());
        }
    }

    static Period parse(String from, String to, End end) {
        LocalDateTime start = local("from", from, false);
        return new Period(ceilMicros(start), upper("to", to, end, start));
    }

    static Upper asOf(String raw) {
        return upper("asOf", raw, End.INCLUSIVE, null);
    }

    private static Upper upper(String name, String raw, End end, LocalDateTime start) {
        LocalDateTime value = local(name, raw, end == End.INCLUSIVE);
        if (value == null) return null;
        boolean dateOnly = raw.trim().length() == 10;
        // Validate the requested interval before rounding either endpoint for JDBC.
        boolean nextMidnight = dateOnly && end == End.INCLUSIVE;
        if (start != null && (start.isAfter(value) || (nextMidnight && start.equals(value)))) {
            throw new ServiceException(ServiceException.Status.BAD_REQUEST, "from must not be after to");
        }
        End effective = dateOnly ? End.EXCLUSIVE : end;
        return new Upper(effective, effective == End.INCLUSIVE ? floorMicros(value) : ceilMicros(value));
    }

    // Stored timestamps have microsecond precision. Preserve comparisons instead of
    // letting the driver round to nearest: <= needs the floor, >= and < need the ceiling.
    static LocalDateTime floorMicros(LocalDateTime value) {
        return value.truncatedTo(ChronoUnit.MICROS);
    }

    static LocalDateTime ceilMicros(LocalDateTime value) {
        if (value == null) return null;
        int remainder = value.getNano() % 1000;
        if (remainder == 0) return value;
        try {
            return value.plusNanos(1000 - remainder);
        } catch (DateTimeException overflow) {
            throw new ServiceException(ServiceException.Status.BAD_REQUEST, "Period boundary out of range");
        }
    }

    private static LocalDateTime local(String name, String raw, boolean includeDay) {
        if (raw == null || raw.isBlank()) return null;
        String value = raw.trim();
        if (value.length() != 10) return dateTime(name, value);
        try {
            LocalDate day = LocalDate.parse(value);
            return (includeDay ? day.plusDays(1) : day).atStartOfDay();
        } catch (DateTimeException invalid) {
            throw new ServiceException(ServiceException.Status.BAD_REQUEST, name + " must be an ISO local date");
        }
    }

    /** Information register history and slices require a time component. */
    public static LocalDateTime dateTime(String name, String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return LocalDateTime.parse(raw.trim());
        } catch (DateTimeException invalid) {
            throw new ServiceException(ServiceException.Status.BAD_REQUEST,
                    name + " must be an ISO local date-time without an offset");
        }
    }
}
