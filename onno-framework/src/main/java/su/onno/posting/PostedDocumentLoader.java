package su.onno.posting;

import su.onno.model.DocumentObject;

import org.jdbi.v3.core.Handle;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Loads persisted document aggregates for chronological posting restoration and for a repost that
 * saves the document first.
 *
 * <p>The framework starter supplies an implementation backed by Spring Data repositories. Core-only
 * embedding can provide its own loader through the extended {@link PostingEngine} constructor.
 */
@FunctionalInterface
public interface PostedDocumentLoader {

    List<DocumentObject> load(Collection<UUID> documentIds);

    /**
     * Loads the documents on the restoration's own transaction. Override it when the loader can
     * use {@code handle}'s connection: the default may need a second connection while the first is
     * held, which can exhaust a pool, and may see documents the transaction does not.
     */
    default List<DocumentObject> load(Handle handle, Collection<UUID> documentIds) {
        return load(documentIds);
    }

    /**
     * Loads one document of exactly {@code type}, posted or not, on the same transaction. Ids are
     * unique per document type only, so a document of another type with this id is not an answer.
     */
    default Optional<DocumentObject> load(Handle handle, Class<? extends DocumentObject> type, UUID documentId) {
        return load(handle, List.of(documentId)).stream()
                .filter(document -> document.getClass() == type && documentId.equals(document.getId()))
                .findFirst();
    }
}
