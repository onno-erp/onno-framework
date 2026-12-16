package su.onno.web.viewstate;

import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.core.statement.UnableToExecuteStatementException;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;

/**
 * Persistence for {@code onno_ui_view_state}: one saved presentation state (visible columns, their
 * order and widths) per user and view key (#625). Like {@code onno_ref_recent} it is infrastructure,
 * created with a plain {@code CREATE TABLE IF NOT EXISTS} at startup and never modelled or served
 * by the generic API.
 *
 * <p>The state is presentation only: it names fields the server already filters by read access, so
 * the store does not interpret it. Validation of the key and the JSON shape belongs to
 * {@link ViewStateController}; every method here is scoped by its {@code owner} argument.
 */
public class ViewStateStore {

    static final String TABLE = "onno_ui_view_state";

    /** Longest view key, in characters. */
    public static final int MAX_KEY_LENGTH = 200;

    /** Longest stored state JSON, in characters. */
    public static final int MAX_STATE_LENGTH = 16_384;

    private final Jdbi jdbi;

    public ViewStateStore(Jdbi jdbi) {
        this.jdbi = jdbi;
        ensureSchema();
    }

    private void ensureSchema() {
        jdbi.useHandle(h -> h.execute("CREATE TABLE IF NOT EXISTS " + TABLE + " (\n" +
                "    _owner VARCHAR(256) NOT NULL,\n" +
                "    _view_key VARCHAR(" + MAX_KEY_LENGTH + ") NOT NULL,\n" +
                "    _state_json VARCHAR(" + MAX_STATE_LENGTH + ") NOT NULL,\n" +
                "    _updated_at TIMESTAMP NOT NULL,\n" +
                "    PRIMARY KEY (_owner, _view_key)\n" +
                ")"));
    }

    /** The owner's saved state JSON for a view, if any. */
    public Optional<String> find(String owner, String viewKey) {
        return jdbi.withHandle(h -> h.createQuery("SELECT _state_json FROM " + TABLE +
                        " WHERE _owner = :owner AND _view_key = :key")
                .bind("owner", owner).bind("key", viewKey)
                .mapTo(String.class)
                .findOne());
    }

    /** Insert or replace the owner's state JSON for a view. */
    public void save(String owner, String viewKey, String stateJson) {
        try {
            upsert(owner, viewKey, stateJson);
        } catch (UnableToExecuteStatementException race) {
            // A concurrent first save of the same view inserted first (duplicate key). PostgreSQL
            // aborts the whole transaction on that error, so retry it: the UPDATE now finds the row.
            upsert(owner, viewKey, stateJson);
        }
    }

    private void upsert(String owner, String viewKey, String stateJson) {
        Timestamp now = Timestamp.from(Instant.now());
        jdbi.useTransaction(h -> {
            int updated = h.createUpdate("UPDATE " + TABLE +
                            " SET _state_json = :json, _updated_at = :now" +
                            " WHERE _owner = :owner AND _view_key = :key")
                    .bind("owner", owner).bind("key", viewKey).bind("json", stateJson).bind("now", now)
                    .execute();
            if (updated == 0) {
                h.createUpdate("INSERT INTO " + TABLE + " (_owner, _view_key, _state_json, _updated_at)" +
                                " VALUES (:owner, :key, :json, :now)")
                        .bind("owner", owner).bind("key", viewKey).bind("json", stateJson).bind("now", now)
                        .execute();
            }
        });
    }

    /** Remove the owner's state for a view (the list's "Reset"); a missing row is not an error. */
    public void delete(String owner, String viewKey) {
        jdbi.useHandle(h -> h.createUpdate("DELETE FROM " + TABLE +
                        " WHERE _owner = :owner AND _view_key = :key")
                .bind("owner", owner).bind("key", viewKey)
                .execute());
    }
}
