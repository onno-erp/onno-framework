package su.onno.web.media;

import java.security.Principal;
import java.util.List;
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

    public void requireRead(String key, AccessSubject subject, Principal principal) {
        if (!validKey(key) || !authenticated(subject)) throw missing();
        var bound = jdbi.withHandle(h -> h.createQuery("SELECT owner_kind, owner_name, owner_id "
                        + "FROM onno_media_owners WHERE media_key = :key").bind("key", key)
                .map((rs, ctx) -> new MediaOwner(rs.getString(1), rs.getString(2), rs.getObject(3, UUID.class))).findOne());
        if (bound.isPresent()) {
            if (canAccess(bound.get(), subject, principal, AccessMode.READ)) return;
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
