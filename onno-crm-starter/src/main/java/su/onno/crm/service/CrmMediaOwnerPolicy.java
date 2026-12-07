package su.onno.crm.service;

import java.security.Principal;
import java.util.List;
import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.crm.repository.ConversationRepository;
import su.onno.web.media.MediaOwner;
import su.onno.web.media.MediaOwnerPolicy;

/** Includes workspace, customer-scope and personal-mailbox privacy on every attachment read. */
public class CrmMediaOwnerPolicy implements MediaOwnerPolicy {
    private final ConversationRepository conversations;
    private final CrmInboxWorkspaceService workspaces;
    private final CrmMediaReferences references;

    public CrmMediaOwnerPolicy(ConversationRepository conversations, CrmInboxWorkspaceService workspaces,
            CrmMediaReferences references) {
        this.conversations = conversations; this.workspaces = workspaces; this.references = references;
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
        // An indexed lookup: this runs for every unbound key, including ones a caller made up.
        return references.conversations(key).stream().map(id -> new MediaOwner("crm", "conversations", id)).toList();
    }
}
