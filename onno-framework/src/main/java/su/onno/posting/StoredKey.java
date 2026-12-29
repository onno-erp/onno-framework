package su.onno.posting;

import su.onno.metadata.AttributeDescriptor;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Time;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.time.temporal.Temporal;
import java.util.Collections;
import java.util.ArrayList;
import java.util.List;

/**
 * Dimension values as they are stored, with an identity and an order that do not depend on whether
 * they came from a Java movement or from a result set. Every node must sort the same rows the same
 * way, so the order is that of the canonical text, not of the values' own types.
 */
final class StoredKey implements Comparable<StoredKey> {

    private final List<String> text;
    private final List<Object> values;

    /** @param values stored (already converted) values, one per dimension */
    StoredKey(List<AttributeDescriptor> dimensions, List<Object> values) {
        this.values = Collections.unmodifiableList(new ArrayList<>(values));
        List<String> canonical = new ArrayList<>(values.size());
        for (int i = 0; i < values.size(); i++) {
            canonical.add(canonical(dimensions.get(i).javaType(), values.get(i)));
        }
        this.text = canonical;
    }

    /** The values to bind; an element may be {@code null}. */
    List<Object> values() {
        return values;
    }

    private static String canonical(Class<?> javaType, Object value) {
        return switch (value) {
            case null -> null;
            case BigDecimal number -> plain(number);
            case Number number -> plain(new BigDecimal(number.toString()));
            case Timestamp timestamp when javaType == Instant.class -> micros(timestamp.toInstant());
            case Timestamp timestamp -> micros(timestamp.toLocalDateTime());
            case OffsetDateTime time -> micros(time.toInstant());
            case Instant instant -> micros(instant);
            case LocalDateTime time -> micros(time);
            case Date date -> date.toLocalDate().toString();
            case Time time -> micros(time.toLocalTime());
            case LocalTime time -> micros(time);
            default -> value.toString();
        };
    }

    private static String plain(BigDecimal number) {
        return number.signum() == 0 ? "0" : number.stripTrailingZeros().toPlainString();
    }

    /** Both supported databases keep microseconds and round to the nearest one. */
    private static String micros(Temporal time) {
        Temporal rounded = time.plus(500, ChronoUnit.NANOS);
        return switch (rounded) {
            case Instant instant -> instant.truncatedTo(ChronoUnit.MICROS).toString();
            case LocalDateTime dateTime -> dateTime.truncatedTo(ChronoUnit.MICROS).toString();
            case LocalTime localTime -> localTime.truncatedTo(ChronoUnit.MICROS).toString();
            default -> rounded.toString();
        };
    }

    @Override
    public int compareTo(StoredKey other) {
        int common = Math.min(text.size(), other.text.size());
        for (int i = 0; i < common; i++) {
            String left = text.get(i);
            String right = other.text.get(i);
            if (left == null || right == null) {
                if (left != right) return left == null ? -1 : 1;
                continue;
            }
            int order = left.compareTo(right);
            if (order != 0) return order;
        }
        return Integer.compare(text.size(), other.text.size());
    }

    @Override
    public boolean equals(Object other) {
        return other instanceof StoredKey key && text.equals(key.text);
    }

    @Override
    public int hashCode() {
        return text.hashCode();
    }

    @Override
    public String toString() {
        return text.toString();
    }
}
