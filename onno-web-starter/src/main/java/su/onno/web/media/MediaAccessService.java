package su.onno.web.media;

import java.security.Principal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.jdbi.v3.core.Jdbi;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.metadata.MetadataRegistry;
import su.onno.service.RecordAccess;
import su.onno.service.WebProperties;

/** Durable, immutable media ownership. Authorization always precedes loading storage bytes. */
public class MediaAccessService {
    private final Jdbi jdbi;
    private final MetadataRegistry registry;
    private final RecordAccess records;
    private final WebProperties web;
    private final MediaProperties media;
    private final Supplier<List<MediaOwnerPolicy>> policies;

    public MediaAccessService(Jdbi jdbi, MetadataRegistry registry, RecordAccess records,
            WebProperties web, MediaProperties media, Supplier<List<MediaOwnerPolicy>> policies) {
        this.jdbi = jdbi; this.registry = registry; this.records = records;
        this.web = web; this.media = media; this.policies = policies;
        jdbi.useHandle(h -> h.execute("CREATE TABLE IF NOT EXISTS onno_media_owners ("
                + "media_key VARCHAR(500) PRIMARY KEY, owner_kind VARCHAR(32) NOT NULL, "
                + "owner_name VARCHAR(255) NOT NULL, owner_id UUID NOT NULL)"));
    }

    public void requireUpload(MediaOwner owner, AccessSubject subject, Principal principal) {
        if (web.isReadOnly()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Application is in read-only mode");
        if (!canAccess(owner, subject, principal, AccessMode.WRITE)) throw missing();
    }

    /** Trusted import/migration API. Never reassign an existing key to a different owner. */
    public void bind(String key, MediaOwner owner) {
        if (!validKey(key) || owner == null || owner.id() == null || owner.kind() == null || owner.name() == null)
            throw new IllegalArgumentException("A storage key and persisted media owner are required");
        jdbi.useHandle(h -> h.createUpdate("INSERT INTO onno_media_owners "
                        + "(media_key, owner_kind, owner_name, owner_id) VALUES (:key, :kind, :name, :id)")
                .bind("key", key).bind("kind", owner.kind()).bind("name", owner.name()).bind("id", owner.id()).execute());
    }

    /**
     * What {@link #bindReferencedRecords()} did: keys newly bound, keys that already had an owner,
     * and keys left unbound because more than one record refers to them.
     */
    public record BindReport(int bound, int alreadyBound, List<String> ambiguous) {}

    /**
     * Trusted upgrade helper for files uploaded before ownership existed. Scans every catalog and
     * document String attribute (tabular-section rows count for their parent record) for references
     * under {@code onno.media.public-base-path} and binds each unbound key to the one record that
     * refers to it. A key several records refer to is not bound, because no single record can be
     * trusted as its owner; it is returned in {@link BindReport#ambiguous()} for the application to
     * settle with {@link #bind}. Existing bindings are never changed, so the call is repeatable.
     *
     * <p>Not run automatically: a stored reference was writable by anyone who could edit that
     * record, so adopting it as ownership is a decision for the application. Run it once after
     * upgrading, for example from an {@code ApplicationRunner}.
     */
    public BindReport bindReferencedRecords() {
        String prefix = media.getPublicBasePath().replaceAll("/$", "") + "/";
        Map<String, Set<MediaOwner>> referenced = new LinkedHashMap<>();
        for (var d : registry.allCatalogs()) {
            collect(referenced, prefix, "catalogs", d.logicalName(), d.tableName(), "_id", d.attributes());
            for (var section : d.tabularSections())
                collect(referenced, prefix, "catalogs", d.logicalName(), section.tableName(), "_parent_id", section.attributes());
        }
        for (var d : registry.allDocuments()) {
            collect(referenced, prefix, "documents", d.logicalName(), d.tableName(), "_id", d.attributes());
            for (var section : d.tabularSections())
                collect(referenced, prefix, "documents", d.logicalName(), section.tableName(), "_parent_id", section.attributes());
        }
        int bound = 0, already = 0;
        List<String> ambiguous = new ArrayList<>();
        for (var entry : referenced.entrySet()) {
            if (owner(entry.getKey()) != null) already++;
            else if (entry.getValue().size() > 1) ambiguous.add(entry.getKey());
            else if (bindIfAbsent(entry.getKey(), entry.getValue().iterator().next())) bound++;
            else already++;
        }
        return new BindReport(bound, already, List.copyOf(ambiguous));
    }

    private void collect(Map<String, Set<MediaOwner>> referenced, String prefix, String kind, String name,
            String table, String idColumn, List<su.onno.metadata.AttributeDescriptor> attributes) {
        for (var attribute : attributes) {
            if (attribute.javaType() != String.class || attribute.isRef() || attribute.secret()) continue;
            String column = attribute.columnName();
            jdbi.useHandle(h -> h.createQuery("SELECT " + idColumn + ", " + column + " FROM " + table
                            + " WHERE " + column + " LIKE :prefix")
                    .bind("prefix", prefix + "%").setFetchSize(500)
                    .map((rs, ctx) -> Map.entry(rs.getObject(1, UUID.class), rs.getString(2)))
                    .forEach(row -> {
                        // A gallery holds several references, one per line.
                        for (String url : row.getValue().split("\n")) {
                            String key = url.strip().startsWith(prefix) ? url.strip().substring(prefix.length()) : null;
                            if (validKey(key))
                                referenced.computeIfAbsent(key, k -> new LinkedHashSet<>())
                                        .add(new MediaOwner(kind, name, row.getKey()));
                        }
                    }));
        }
    }

    /** Bind {@code key} unless it already has an owner. Returns whether this call bound it. */
    public boolean bindIfAbsent(String key, MediaOwner owner) {
        if (owner(key) != null) return false;
        try {
            bind(key, owner);
            return true;
        } catch (org.jdbi.v3.core.statement.UnableToExecuteStatementException raced) {
            if (owner(key) != null) return false; // another node bound it first
            throw raced;
        }
    }

    private MediaOwner owner(String key) {
        return jdbi.withHandle(h -> h.createQuery("SELECT owner_kind, owner_name, owner_id "
                        + "FROM onno_media_owners WHERE media_key = :key").bind("key", key)
                .map((rs, ctx) -> new MediaOwner(rs.getString(1), rs.getString(2), rs.getObject(3, UUID.class)))
                .findOne().orElse(null));
    }

    public void requireRead(String key, AccessSubject subject, Principal principal) {
        if (!validKey(key) || !authenticated(subject)) throw missing();
        var bound = owner(key);
        if (bound != null) {
            if (canAccess(bound, subject, principal, AccessMode.READ)) return;
            throw missing(); // A stored owner is authoritative; never fall back after denial.
        }
        for (var policy : policies.get()) {
            for (var owner : policy.owners(key)) {
                if (policy.supports(owner) && policy.canAccess(owner, subject, principal, AccessMode.READ)) return;
            }
        }
        throw missing(); // Legacy/orphan files are not bearer capabilities, even for an administrator.
    }

    public void requireReadUrl(String url, AccessSubject subject, Principal principal) {
        String prefix = media.getPublicBasePath().replaceAll("/$", "") + "/";
        if (url == null || !url.startsWith(prefix)) throw missing();
        requireRead(url.substring(prefix.length()), subject, principal);
    }

    private boolean canAccess(MediaOwner owner, AccessSubject subject, Principal principal, AccessMode mode) {
        if (owner == null || owner.id() == null || owner.kind() == null || owner.name() == null || !authenticated(subject)) return false;
        for (var policy : policies.get()) if (policy.supports(owner)) return policy.canAccess(owner, subject, principal, mode);
        Class<?> type = switch (owner.kind()) {
            case "catalogs" -> registry.allCatalogs().stream().filter(d -> matches(d.logicalName(), owner.name()))
                    .map(d -> d.javaClass()).findFirst().orElse(null);
            case "documents" -> registry.allDocuments().stream().filter(d -> matches(d.logicalName(), owner.name()))
                    .map(d -> d.javaClass()).findFirst().orElse(null);
            default -> null;
        };
        if (type == null || !records.can(subject, type, owner.id(), mode)) return false;
        String table = owner.kind().equals("catalogs") ? registry.getCatalogDescriptor(type).tableName()
                : registry.getDocumentDescriptor(type).tableName();
        return jdbi.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM " + table
                        + " WHERE _id = :id AND _deletion_mark = FALSE")
                .bind("id", owner.id()).mapTo(Long.class).one()) > 0;
    }

    private static boolean matches(String logical, String name) {
        return logical.replace(" ", "").replace("_", "").equalsIgnoreCase(name.replace(" ", "").replace("_", ""));
    }

    private static boolean validKey(String key) {
        return key != null && key.length() <= 500 && key.matches("[A-Za-z0-9_./-]+")
                && !key.startsWith("/") && !key.contains("..") && !key.contains("//");
    }

    private static boolean authenticated(AccessSubject subject) {
        return subject instanceof AccessSubject.User user && user.username() != null && !user.username().isBlank();
    }

    private static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND, "Media not found"); }
}
