package su.onno.spring;

import su.onno.metadata.MetadataRegistry;
import su.onno.schema.SchemaGenerator;
import su.onno.spring.fixtures.TestStarterInvoice;
import su.onno.spring.fixtures.TestStarterInvoiceRepository;
import su.onno.spring.fixtures.TestStarterLine;

import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Restoration loads documents on the posting transaction's own connection: a second one would come
 * from the same pool, where as many postings as the pool is large would wait for each other, and
 * would read another snapshot.
 */
@SpringJUnitConfig(TabularSectionRepositoryIT.Config.class)
class PostedDocumentLoaderConnectionIT {

    @Autowired
    private TestStarterInvoiceRepository invoices;

    @Autowired
    private MetadataRegistry registry;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private ApplicationContext context;

    @Test
    void readsWholeDocumentsThroughThePostingTransaction() {
        Jdbi jdbi = Jdbi.create(dataSource);
        new SchemaGenerator(registry).execute(jdbi);
        TestStarterInvoice invoice = new TestStarterInvoice();
        invoice.setNumber("L-1");
        invoice.setDate(LocalDateTime.of(2026, 6, 4, 10, 0));
        invoice.setCounterparty("before");
        invoice.getItems().add(new TestStarterLine());
        UUID id = invoices.save(invoice).getId();
        var loader = new SpringPostedDocumentLoader(registry, context, dataSource);

        jdbi.useTransaction(handle -> {
            handle.createUpdate("UPDATE " + registry.getDocumentDescriptor(TestStarterInvoice.class).tableName()
                    + " SET counterparty = 'uncommitted' WHERE _id = :id").bind("id", id).execute();

            assertThat(loader.load(handle, List.of(id))).singleElement()
                    .isInstanceOfSatisfying(TestStarterInvoice.class, loaded -> {
                        assertThat(loaded.getCounterparty()).isEqualTo("uncommitted");
                        assertThat(loaded.getItems()).hasSize(1);
                    });
            assertThat(TransactionSynchronizationManager.hasResource(dataSource)).isFalse();
            assertThat(handle.isInTransaction()).as("loading leaves the transaction open").isTrue();
            handle.rollback();
        });

        assertThat(invoices.findById(id).orElseThrow().getCounterparty()).isEqualTo("before");
    }
}
