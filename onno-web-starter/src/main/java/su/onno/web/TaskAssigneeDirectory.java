package su.onno.web;

import su.onno.access.AccessSubject;
import su.onno.error.AccessDeniedException;
import su.onno.error.ConflictException;
import su.onno.error.FrameworkException;
import su.onno.error.InvalidRequestException;
import su.onno.service.AccessService;
import su.onno.service.AccessSubjectResolver;
import su.onno.service.CatalogQueryService;
import su.onno.service.IdentityBinding;
import su.onno.identity.IdentityLink;

import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.web.comments.CommentAuthorAvatars;

import java.security.Principal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import su.onno.process.ProcessActorId;
import su.onno.process.ProcessIdentity;

/**
 * Resolves task assignees from the identity catalog configured by
 * {@link IdentityBinding#identity()}.
 */
public final class TaskAssigneeDirectory {

    private final MetadataRegistry registry;
    private final CatalogQueryService catalogs;
    private final AccessService access;
    private final IdentityBinding layout;
    private final CommentAuthorAvatars avatars;
    private final AccessSubjectResolver subjects;

    /** @deprecated Use the constructor taking {@link AccessSubjectResolver} so record policies see the linked record id. */
    @Deprecated
    public TaskAssigneeDirectory(
            MetadataRegistry registry,
            CatalogQueryService catalogs,
            AccessService access,
            IdentityBinding layout,
            CommentAuthorAvatars avatars
    ) {
        this(registry, catalogs, access, layout, avatars, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public TaskAssigneeDirectory(
            MetadataRegistry registry,
            CatalogQueryService catalogs,
            AccessService access,
            IdentityBinding layout,
            CommentAuthorAvatars avatars,
            AccessSubjectResolver subjects
    ) {
        this.registry = registry;
        this.catalogs = catalogs;
        this.access = access;
        this.layout = layout;
        this.avatars = avatars;
        this.subjects = subjects;
    }

    /** The record-scoped subject of the caller: only identities it may read are offered. */
    private AccessSubject subject(Principal principal) {
        return subjects != null
                ? subjects.resolve(principal)
                : AccessSubject.user(access.username(principal), access.roles(principal));
    }

    public List<AssigneeOption> search(String query, Principal principal) {
        return search(query, subject(principal));
    }

    public List<AssigneeOption> search(String query, AccessSubject caller) {
        IdentityLink link = layout.identity();
        if (link == null) {
            return List.of();
        }
        CatalogDescriptor descriptor = registry.allCatalogs().stream()
                .filter(catalog -> catalog.javaClass().equals(link.javaClass()))
                .findFirst().orElse(null);
        if (descriptor == null || !access.canRead(caller, descriptor)) {
            return List.of();
        }
        AttributeDescriptor login = descriptor.attributes().stream()
                .filter(attribute -> attribute.fieldName().equals(link.loginField()))
                .findFirst().orElse(null);
        if (login == null) {
            return List.of();
        }
        List<Map<String, Object>> rows =
                catalogs.search(caller, descriptor, query == null ? "" : query.trim(), 20);
        Map<String, String> avatarUrls = avatars == null
                ? Map.of()
                : avatars.avatarsFor(rows.stream().map(row -> text(row.get("_id"))).toList());
        return rows.stream()
                .map(row -> option(row, login.columnName(), avatarUrls.get(text(row.get("_id")))))
                .filter(option -> option.username() != null && !option.username().isBlank())
                .toList();
    }

    public ProcessIdentity require(String actorId, Principal principal) {
        return require(actorId, subject(principal));
    }

    public ProcessIdentity require(String actorId, AccessSubject caller) {
        Directory directory = directory(caller);
        UUID id;
        try {
            id = UUID.fromString(actorId);
        } catch (RuntimeException exception) {
            throw new InvalidRequestException("targetActorId must be an identity record UUID");
        }
        AssigneeOption option = option(
                catalogs.get(caller, directory.descriptor(), id), directory.loginColumn(), null);
        if (option.username() == null || option.username().isBlank()) {
            throw new InvalidRequestException("Selected identity has no configured login");
        }
        return new ProcessIdentity(
                ProcessActorId.of(option.actorId()), option.username(), option.display());
    }

    private static AssigneeOption option(
            Map<String, Object> row,
            String loginColumn,
            String avatarUrl
    ) {
        String username = text(row.get(loginColumn));
        String display = text(row.get("_description"));
        String id = text(row.get("_id"));
        return new AssigneeOption(id, username, display == null ? username : display, avatarUrl);
    }

    private static String text(Object value) {
        return value == null ? null : value.toString();
    }

    private Directory directory(AccessSubject caller) {
        IdentityLink link = layout.identity();
        if (link == null) {
            throw new ConflictException("An IdentityLink bean is required for task delegation");
        }
        CatalogDescriptor descriptor = registry.allCatalogs().stream()
                .filter(catalog -> catalog.javaClass().equals(link.javaClass()))
                .findFirst().orElseThrow(() ->
                        new FrameworkException("Identity catalog is not registered"));
        if (!access.canRead(caller, descriptor)) {
            throw new AccessDeniedException("Current user cannot read the identity catalog");
        }
        AttributeDescriptor login = descriptor.attributes().stream()
                .filter(attribute -> attribute.fieldName().equals(link.loginField()))
                .findFirst().orElseThrow(() ->
                        new FrameworkException("Identity login field is not registered"));
        return new Directory(descriptor, login.columnName());
    }

    private record Directory(CatalogDescriptor descriptor, String loginColumn) {
    }

    public record AssigneeOption(
            String actorId,
            String username,
            String display,
            String avatarUrl
    ) {
    }
}
