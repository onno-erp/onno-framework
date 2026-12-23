package su.onno.crm.service;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.jdbi.v3.core.Handle;
import org.jdbi.v3.core.Jdbi;
import org.springframework.data.relational.core.mapping.event.AfterSaveCallback;
import su.onno.crm.domain.ConversationMessage;
import su.onno.metadata.MetadataRegistry;
import su.onno.web.media.MediaProperties;

/**
 * Which messages refer to a media key: an indexed projection of {@code ConversationMessage.attachments}.
 *
 * <p>An attachment is readable through the conversation its message is in <em>now</em>, so the
 * projection maps a key to messages rather than conversations and follows a message that a
 * consolidation moves. It is written in the transaction of every repository save, and messages
 * saved before it existed are projected once, on the first lookup after startup.
 */
public class CrmMediaReferences implements AfterSaveCallback<ConversationMessage> {
    private static final String TABLE = "onno_crm_media_refs";

    private final Jdbi jdbi;
    private final MetadataRegistry registry;
    private final String prefix;
    private final AtomicBoolean projected = new AtomicBoolean();

    public CrmMediaReferences(Jdbi jdbi, MetadataRegistry registry, MediaProperties properties) {
        this.jdbi = jdbi;
        this.registry = registry;
        this.prefix = properties.getPublicBasePath().replaceAll("/$", "") + "/";
        jdbi.useHandle(h -> h.execute("CREATE TABLE IF NOT EXISTS " + TABLE + " ("
                + "media_key VARCHAR(500) NOT NULL, message_id UUID NOT NULL, "
                + "PRIMARY KEY (media_key, message_id))"));
    }

    @Override
    public ConversationMessage onAfterSave(ConversationMessage message) {
        if (message.getId() != null) {
            jdbi.useHandle(h -> {
                h.createUpdate("DELETE FROM " + TABLE + " WHERE message_id = :id").bind("id", message.getId()).execute();
                insert(h, message.getId(), message.getAttachments());
            });
        }
        return message;
    }

    /** The live conversations whose messages carry {@code key}. */
    public List<UUID> conversations(String key) {
        projectExisting();
        return jdbi.withHandle(h -> h.createQuery("SELECT DISTINCT m.conversation FROM " + TABLE + " r JOIN "
                        + messages() + " m ON m._id = r.message_id "
                        + "WHERE r.media_key = :key AND m._deletion_mark = FALSE")
                .bind("key", key).setMaxRows(100).mapTo(UUID.class).list());
    }

    /** One pass over messages that predate the projection; repeatable, and safe on several nodes. */
    private void projectExisting() {
        if (projected.get()) return;
        synchronized (projected) {
            if (projected.get()) return;
            jdbi.useHandle(h -> h.createQuery("SELECT m._id, m.attachments FROM " + messages() + " m "
                            + "WHERE m.attachments IS NOT NULL AND NOT EXISTS "
                            + "(SELECT 1 FROM " + TABLE + " r WHERE r.message_id = m._id)")
                    .setFetchSize(500)
                    .map((rs, ctx) -> java.util.Map.entry(rs.getObject(1, UUID.class), rs.getString(2)))
                    .list()
                    .forEach(row -> insert(h, row.getKey(), row.getValue())));
            projected.set(true);
        }
    }

    private void insert(Handle handle, UUID message, String attachments) {
        for (String key : keys(attachments)) {
            handle.createUpdate("INSERT INTO " + TABLE + " (media_key, message_id) "
                            + "SELECT CAST(:key AS VARCHAR(500)), CAST(:id AS UUID) WHERE NOT EXISTS "
                            + "(SELECT 1 FROM " + TABLE + " WHERE media_key = :key AND message_id = :id)")
                    .bind("key", key).bind("id", message).execute();
        }
    }

    /** Whole newline-separated references under the media base path; anything else is not a key. */
    private Set<String> keys(String attachments) {
        Set<String> keys = new LinkedHashSet<>();
        if (attachments == null) return keys;
        for (String line : attachments.split("\\n")) {
            String url = line.strip();
            if (url.startsWith(prefix) && url.length() > prefix.length() && url.length() - prefix.length() <= 500)
                keys.add(url.substring(prefix.length()));
        }
        return keys;
    }

    private String messages() {
        return registry.getCatalogDescriptor(ConversationMessage.class).tableName();
    }
}
