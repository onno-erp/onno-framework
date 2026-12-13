package su.onno.query;

import org.jdbi.v3.core.mapper.MapMapper;
import org.jdbi.v3.core.mapper.MapMappers;
import org.jdbi.v3.core.mapper.RowMapper;
import org.jdbi.v3.core.statement.StatementContext;

import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Types;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Map;

/** Reads timestamp columns without passing wall-clock fields through the JVM time zone. */
public final class TemporalRowMapper extends MapMapper {
    public static final TemporalRowMapper INSTANCE = new TemporalRowMapper();

    private TemporalRowMapper() {}

    private record Column(int index, String key, Class<?> type) {}

    @Override
    public RowMapper<Map<String, Object>> specialize(ResultSet result, StatementContext context) throws SQLException {
        var delegate = super.specialize(result, context);
        var metadata = result.getMetaData();
        var keyCase = context.getConfig(MapMappers.class).getCaseChange();
        var columns = new ArrayList<Column>();
        for (int i = 1; i <= metadata.getColumnCount(); i++) {
            Class<?> type = timestampType(metadata, i);
            if (type != null) {
                String label = metadata.getColumnLabel(i);
                columns.add(new Column(i, keyCase.apply(label == null ? metadata.getColumnName(i) : label), type));
            }
        }
        if (columns.isEmpty()) return delegate;
        return (rs, ctx) -> {
            var row = delegate.map(rs, ctx);
            for (Column column : columns) {
                row.put(column.key(), rs.getObject(column.index(), column.type()));
            }
            return row;
        };
    }

    static Class<?> timestampType(ResultSetMetaData metadata, int index) throws SQLException {
        return switch (metadata.getColumnType(index)) {
            case Types.TIMESTAMP_WITH_TIMEZONE -> OffsetDateTime.class;
            case Types.TIMESTAMP -> "timestamptz".equalsIgnoreCase(metadata.getColumnTypeName(index))
                    ? OffsetDateTime.class : LocalDateTime.class;
            default -> null;
        };
    }
}
