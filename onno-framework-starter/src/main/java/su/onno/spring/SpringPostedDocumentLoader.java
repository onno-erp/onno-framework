package su.onno.spring;

import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.model.DocumentObject;
import su.onno.posting.PostedDocumentLoader;

import org.jdbi.v3.core.Handle;
import org.springframework.context.ApplicationContext;
import org.springframework.data.jdbc.core.JdbcAggregateOperations;
import org.springframework.data.repository.CrudRepository;
import org.springframework.data.repository.support.Repositories;
import org.springframework.jdbc.datasource.ConnectionHolder;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * Loads complete Spring Data document aggregates, including tabular sections, for chronological
 * posting restoration.
 */
public final class SpringPostedDocumentLoader implements PostedDocumentLoader {

    private static final int DOCUMENTS_PER_STATEMENT = 1000;

    private final MetadataRegistry registry;
    private final ApplicationContext context;
    private final Repositories repositories;
    private final DataSource dataSource;

    public SpringPostedDocumentLoader(MetadataRegistry registry, ApplicationContext context) {
        this(registry, context, null);
    }

    /** @param dataSource the one posting and the repositories share, or {@code null} to load on another connection */
    public SpringPostedDocumentLoader(MetadataRegistry registry, ApplicationContext context, DataSource dataSource) {
        this.registry = registry;
        this.context = context;
        this.repositories = new Repositories(context);
        this.dataSource = dataSource;
    }

    /**
     * Lends the posting transaction's connection to the repositories, which join it like any
     * surrounding transaction.
     */
    @Override
    public List<DocumentObject> load(Handle handle, Collection<UUID> documentIds) {
        return onConnectionOf(handle, () -> load(documentIds));
    }

    /** Asks the persistence layer itself: a document type needs no typed repository. */
    @Override
    public Optional<DocumentObject> load(Handle handle, Class<? extends DocumentObject> type, UUID documentId) {
        JdbcAggregateOperations aggregates = context.getBean(JdbcAggregateOperations.class);
        return onConnectionOf(handle, () -> Optional.ofNullable(aggregates.findById(documentId, type)));
    }

    private <T> T onConnectionOf(Handle handle, Supplier<T> work) {
        if (dataSource == null || TransactionSynchronizationManager.hasResource(dataSource)) return work.get();
        TransactionSynchronizationManager.bindResource(dataSource,
                new ConnectionHolder(handle.getConnection(), true));
        try {
            return work.get();
        } finally {
            TransactionSynchronizationManager.unbindResource(dataSource);
        }
    }

    @Override
    public List<DocumentObject> load(Collection<UUID> documentIds) {
        List<DocumentObject> loaded = new ArrayList<>();
        List<UUID> ids = List.copyOf(documentIds);
        for (int from = 0; from < ids.size(); from += DOCUMENTS_PER_STATEMENT) {
            load(ids.subList(from, Math.min(ids.size(), from + DOCUMENTS_PER_STATEMENT)), loaded);
        }
        return loaded;
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private void load(List<UUID> documentIds, List<DocumentObject> loaded) {
        int complete = loaded.size() + documentIds.size();
        for (DocumentDescriptor descriptor : registry.allDocuments()) {
            if (loaded.size() == complete) return;
            Object candidate = repositories.getRepositoryFor(descriptor.javaClass()).orElse(null);
            if (!(candidate instanceof CrudRepository repository)) continue;
            for (Object entity : repository.findAllById(documentIds)) {
                if (entity instanceof DocumentObject document) {
                    loaded.add(document);
                }
            }
        }
    }
}
