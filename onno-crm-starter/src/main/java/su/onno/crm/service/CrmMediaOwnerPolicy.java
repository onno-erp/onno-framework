package su.onno.crm.service;

import java.security.Principal;
import java.util.List;
import java.util.UUID;
import org.jdbi.v3.core.Jdbi;
import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.crm.domain.ConversationMessage;
import su.onno.crm.repository.ConversationRepository;
import su.onno.metadata.MetadataRegistry;
import su.onno.web.media.MediaOwner;
import su.onno.web.media.MediaOwnerPolicy;
import su.onno.web.media.MediaProperties;

/** Includes workspace, customer-scope and personal-mailbox privacy on every attachment read. */
public class CrmMediaOwnerPolicy implements MediaOwnerPolicy {
    private final Jdbi jdbi;
    private final MetadataRegistry registry;
    private final ConversationRepository conversations;
    private final CrmInboxWorkspaceService workspaces;
    private final MediaProperties properties;

    public CrmMediaOwnerPolicy(Jdbi jdbi, MetadataRegistry registry, ConversationRepository conversations,
            CrmInboxWorkspaceService workspaces, MediaProperties properties) {
        this.jdbi = jdbi; this.registry = registry; this.conversations = conversations;
        this.workspaces = workspaces; this.properties = properties;
    }

    @Override public boolean supports(MediaOwner owner) {
        return "crm".equals(owner.kind()) && "conversations".equals(owner.name());
    }

    @Override public boolean canAccess(MediaOwner owner, AccessSubject subject, Principal principal, AccessMode mode) {
        return principal != null && conversations.findActiveById(owner.id())
                .filter(c -> workspaces.canAccess(c, principal, mode == AccessMode.WRITE)).isPresent();
    }

    @Override public List<MediaOwner> owners(String key) {
        // Incoming attachments (including Gmail's lazy keys) are owned by their persisted message.
        // Match whole newline-separated references, never substrings or SQL LIKE wildcards.
        String url = properties.getPublicBasePath().replaceAll("/$", "") + "/" + key;
        String table = registry.getCatalogDescriptor(ConversationMessage.class).tableName();
        return jdbi.withHandle(h -> h.createQuery("SELECT DISTINCT conversation FROM " + table
                        + " WHERE _deletion_mark = FALSE AND POSITION(:needle IN CONCAT(:nl, attachments, :nl)) > 0")
                .bind("needle", "\n" + url + "\n").bind("nl", "\n").setMaxRows(100)
                .mapTo(UUID.class).list().stream().map(id -> new MediaOwner("crm", "conversations", id)).toList());
    }
}
