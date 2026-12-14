package su.onno.crm.service;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.Test;
import su.onno.access.*;
import su.onno.crm.domain.*;
import su.onno.crm.repository.ConversationRepository;
import su.onno.metadata.*;
import su.onno.service.*;
import su.onno.web.media.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class CrmMediaOwnerPolicyTest {
    @Test void importedFilesRequireCurrentConversationPermissionAndMatchWholeReferences() {
        var db = Jdbi.create("jdbc:h2:mem:crmmedia" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        var registry = new MetadataRegistry();
        var descriptor = new MetadataScanner(new DefaultNamingStrategy()).scan(ConversationMessage.class);
        registry.registerCatalog(descriptor);
        UUID id = UUID.randomUUID();
        UUID messageId = UUID.randomUUID();
        db.useHandle(h -> {
            h.execute("CREATE TABLE " + descriptor.tableName() + " (_id UUID, conversation UUID, attachments VARCHAR(4000), _deletion_mark BOOLEAN)");
            h.execute("INSERT INTO " + descriptor.tableName() + " VALUES (?, ?, ?, FALSE)", messageId, id,
                    "/api/media/gmail/123/a.pdf\n/api/media/2026/b.png");
        });
        var conversations = mock(ConversationRepository.class);
        var workspaces = mock(CrmInboxWorkspaceService.class);
        var conversation = new Conversation(); conversation.setId(id);
        when(conversations.findActiveById(id)).thenReturn(Optional.of(conversation));
        java.security.Principal principal = () -> "agent";
        var subject = AccessSubject.user("agent", Set.of("SUPPORT"));
        // The message predates the projection: the first lookup projects it.
        var references = new CrmMediaReferences(db, registry, new MediaProperties());
        var policy = new CrmMediaOwnerPolicy(conversations, workspaces, references);
        var service = new MediaAccessService(db, registry, mock(RecordAccess.class), new WebProperties(),
                new MediaProperties(), () -> List.of(policy));
        var owner = new MediaOwner("crm", "conversations", id);
        assertThat(policy.owners("gmail/123/a.pdf")).containsExactly(owner);
        assertThat(policy.owners("gmail/123/a.pd")).isEmpty();
        assertThat(policy.owners("2026/b.png")).containsExactly(owner);
        when(workspaces.canAccess(conversation, principal, false)).thenReturn(true);
        service.requireRead("gmail/123/a.pdf", subject, principal);
        // A reader may see the message but cannot create attachments in that conversation.
        assertThatThrownBy(() -> service.requireUpload(owner, subject, principal))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        when(workspaces.canAccess(conversation, principal, true)).thenReturn(true);
        service.requireUpload(owner, subject, principal);
        // The authoritative registry must not fall through to a readable imported reference.
        service.bind("gmail/123/a.pdf", new MediaOwner("catalogs", "Unknown", id));
        assertThatThrownBy(() -> service.requireRead("gmail/123/a.pdf", subject, principal))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        when(workspaces.canAccess(conversation, principal, false)).thenReturn(false);
        assertThatThrownBy(() -> service.requireRead("2026/b.png", subject, principal))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        db.useHandle(h -> h.execute("UPDATE " + descriptor.tableName() + " SET _deletion_mark = TRUE"));
        assertThat(policy.owners("2026/b.png")).isEmpty();
    }

    @Test void savedMessagesAreProjectedAndFollowTheirCurrentConversation() {
        var db = Jdbi.create("jdbc:h2:mem:crmrefs" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        var registry = new MetadataRegistry();
        var descriptor = new MetadataScanner(new DefaultNamingStrategy()).scan(ConversationMessage.class);
        registry.registerCatalog(descriptor);
        UUID first = UUID.randomUUID(), second = UUID.randomUUID();
        var message = new ConversationMessage();
        message.setId(UUID.randomUUID());
        message.setAttachments("/api/media/2026/a.png\nhttps://example.test/not-ours.png");
        db.useHandle(h -> {
            h.execute("CREATE TABLE " + descriptor.tableName() + " (_id UUID, conversation UUID, attachments VARCHAR(4000), _deletion_mark BOOLEAN)");
            h.execute("INSERT INTO " + descriptor.tableName() + " VALUES (?, ?, ?, FALSE)", message.getId(), first, message.getAttachments());
        });
        var references = new CrmMediaReferences(db, registry, new MediaProperties());

        references.onAfterSave(message);
        assertThat(references.conversations("2026/a.png")).containsExactly(first);
        assertThat(references.conversations("2026/a.pn")).isEmpty();

        // A consolidation moves the message; the attachment is read through its new conversation.
        db.useHandle(h -> h.execute("UPDATE " + descriptor.tableName() + " SET conversation = ?", second));
        assertThat(references.conversations("2026/a.png")).containsExactly(second);

        // Replacing the attachments drops the old reference.
        message.setAttachments("/api/media/2026/b.png");
        references.onAfterSave(message);
        assertThat(references.conversations("2026/a.png")).isEmpty();
        assertThat(references.conversations("2026/b.png")).containsExactly(second);
    }

    @Test void trustedCodeWithoutAPrincipalAttachesWithoutAReadCheck() {
        var attachments = new CrmAttachments(mock(MediaStorage.class), new MediaProperties());
        var access = mock(MediaAccessService.class);
        var subjects = mock(AccessSubjectResolver.class);
        attachments.configureMediaAccess(new org.springframework.beans.factory.support.StaticListableBeanFactory(
                java.util.Map.of("access", access)).getBeanProvider(MediaAccessService.class), subjects);

        assertThat(attachments.accept(List.of("/api/media/2026/report.pdf"), null))
                .containsExactly("/api/media/2026/report.pdf");
        verifyNoInteractions(access, subjects);
    }

    @Test void replyChecksReferencesBeforeReadingOrForwardingThem() {
        var storage = mock(MediaStorage.class);
        var attachments = new CrmAttachments(storage, new MediaProperties());
        var access = mock(MediaAccessService.class);
        var subjects = mock(AccessSubjectResolver.class);
        var provider = new org.springframework.beans.factory.support.StaticListableBeanFactory(java.util.Map.of("access", access))
                .getBeanProvider(MediaAccessService.class);
        attachments.configureMediaAccess(provider, subjects);
        java.security.Principal principal = () -> "agent";
        var subject = AccessSubject.user("agent", Set.of("SUPPORT"));
        when(subjects.resolve(principal)).thenReturn(subject);
        doThrow(new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND))
                .when(access).requireReadUrl("/api/media/stolen.pdf", subject, principal);
        assertThatThrownBy(() -> attachments.accept(List.of("/api/media/stolen.pdf"), principal))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        verifyNoInteractions(storage);
    }
}
