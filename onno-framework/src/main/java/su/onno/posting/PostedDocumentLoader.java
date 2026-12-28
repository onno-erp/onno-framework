package su.onno.posting;

import su.onno.model.DocumentObject;

import org.jdbi.v3.core.Handle;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

/**
 * Loads persisted document aggregates for chronological posting restoration.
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
}
