package su.onno.importer;

import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import su.onno.access.AccessSubject;
import su.onno.access.FieldWriteAccess;
import su.onno.access.FieldWritePolicy;
import su.onno.access.RoleGrants;
import su.onno.access.RoleKey;
import su.onno.annotations.Attribute;
import su.onno.annotations.Catalog;
import su.onno.annotations.Document;
import su.onno.annotations.TabularSection;
import su.onno.lifecycle.BeforeWriteHandler;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.CatalogObject;
import su.onno.model.DocumentObject;
import su.onno.model.TabularSectionRow;
import su.onno.numbering.NumberGenerator;
import su.onno.schema.SchemaGenerator;
import su.onno.service.AccessService;
import su.onno.service.CatalogCommandService;
import su.onno.service.CatalogQueryService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.TestEntityStore;
import su.onno.service.WebProperties;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Verifies CSV imports go through real {@link FieldWriteAccess} enforcement for both create and
 * upsert (dry-run and real) across catalogs, documents, and tabular-section columns.
 */
class FieldWriteImportIntegrationTest {

    enum AppRole implements RoleKey { CLERK, MANAGER }

    @Catalog(name = "ImpProducts", codePrefix = "IP-")
    @SuppressWarnings("unused")
    public static class Product extends CatalogObject implements BeforeWriteHandler {
        @Attribute
        private String title;
        @Attribute(readOnly = true)
        private String slug;
        @Attribute
        private BigDecimal discount = BigDecimal.ZERO;

        public BigDecimal getDiscount() {
            return discount;
        }

        @Override
        public void beforeWrite() {
            this.slug = title == null ? null : title.toLowerCase();
        }
    }

    @Document(name = "ImpOrders", numberPrefix = "IO-")
    @SuppressWarnings("unused")
    public static class Order extends DocumentObject implements BeforeWriteHandler {
        @Attribute
        private String note;
        @TabularSection(name = "items")
        private List<OrderLine> items = new ArrayList<>();

        @Override
        public void beforeWrite() {
            for (OrderLine line : items) {
                line.amount = line.quantity.multiply(line.price);
            }
        }
    }

    @SuppressWarnings("unused")
    public static class OrderLine extends TabularSectionRow {
        @Attribute
        private BigDecimal quantity = BigDecimal.ONE;
        @Attribute
        private BigDecimal price = BigDecimal.TEN;
        @Attribute(readOnly = true)
        private BigDecimal amount;
    }

    private static final RoleGrants GRANTS = RoleGrants.of(AppRole.class)
            .role(AppRole.CLERK, r -> r.write(Product.class, Order.class))
            .role(AppRole.MANAGER, r -> r.write(Product.class, Order.class));

    private TestEntityStore.Stack stack;
    private CatalogDescriptor productDesc;
    private DocumentDescriptor orderDesc;
    private CatalogCsvImportService catalogImport;
    private DocumentCsvImportService documentImport;
    private CatalogQueryService catalogQuery;
    private DocumentQueryService documentQuery;

    private final AccessSubject clerk = AccessSubject.user("clerk", Set.of("CLERK"));
    private final AccessSubject manager = AccessSubject.user("manager", Set.of("MANAGER"));

    @BeforeEach
    void setUp() {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        Jdbi jdbi = Jdbi.create(ds);

        MetadataScanner scanner = new MetadataScanner(new DefaultNamingStrategy());
        MetadataRegistry registry = new MetadataRegistry();
        productDesc = scanner.scan(Product.class);
        orderDesc = scanner.scanDocument(Order.class);
        registry.registerCatalog(productDesc);
        registry.registerDocument(orderDesc);
        new SchemaGenerator(registry).execute(jdbi);

        AtomicInteger seq = new AtomicInteger();
        NumberGenerator numbers = new NumberGenerator() {
            @Override
            public String nextNumber(String entity, int length) {
                return "IO-" + seq.incrementAndGet();
            }

            @Override
            public String nextCode(String entity, int length) {
                return "IP-" + seq.incrementAndGet();
            }
        };
        AccessService access = new AccessService(registry, GRANTS);
        FieldWriteAccess fieldWrites = new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(Product.class, f -> f.field(Product::getDiscount).editableBy(AppRole.MANAGER)),
                FieldWritePolicy.of(Order.class, f -> f.field("items.price").editableBy(AppRole.MANAGER))
        ), GRANTS);

        stack = TestEntityStore.builder(ds, registry).numbers(numbers).build();
        catalogQuery = new CatalogQueryService(registry, stack.jdbi());
        documentQuery = new DocumentQueryService(registry, stack.jdbi());
        CatalogCommandService catalogCommands = new CatalogCommandService(registry, stack.jdbi(), new WebProperties(),
                catalogQuery, access, stack.store(), fieldWrites);
        DocumentCommandService documentCommands = new DocumentCommandService(registry, stack.jdbi(), new WebProperties(),
                null, documentQuery, access, stack.store(), fieldWrites);
        catalogImport = new CatalogCsvImportService(stack.jdbi(), catalogCommands, new OnnoImportProperties());
        documentImport = new DocumentCsvImportService(stack.jdbi(), documentCommands, new OnnoImportProperties());
    }

    @AfterEach
    void tearDown() {
        stack.close();
    }

    @Test
    void catalogImportIgnoresLockedOnCreateAndRejectsChangedOnUpsertAndDryRun() {
        byte[] createCsv = """
                Code,Title,Slug,Discount
                IP-1,Alpha,spoofed,99
                """.getBytes(StandardCharsets.UTF_8);
        Map<String, String> mapping = Map.of(
                "code", "Code", "title", "Title", "slug", "Slug", "discount", "Discount");

        ImportResult created = catalogImport.importCatalog(productDesc, createCsv, null, mapping,
                CatalogImportMode.CREATE_ONLY, false, clerk);
        assertThat(created.created()).isEqualTo(1);
        assertThat(created.errors()).isEmpty();

        UUID id = stack.jdbi().withHandle(h -> h.createQuery(
                        "SELECT _id FROM " + productDesc.tableName() + " WHERE _code = 'IP-1'")
                .mapTo(UUID.class).one());
        Map<String, Object> stored = catalogQuery.get(clerk, productDesc, id);
        assertThat(stored.get("slug")).isEqualTo("alpha");
        assertThat((BigDecimal) stored.get("discount")).isEqualByComparingTo("0");

        // Unchanged protected values pass upsert for clerk.
        byte[] unchangedCsv = """
                Code,Title,Slug,Discount
                IP-1,Beta,alpha,0.00
                """.getBytes(StandardCharsets.UTF_8);
        ImportResult unchanged = catalogImport.importCatalog(productDesc, unchangedCsv, null, mapping,
                CatalogImportMode.UPSERT_BY_CODE, false, clerk);
        assertThat(unchanged.updated()).isEqualTo(1);
        assertThat(catalogQuery.get(clerk, productDesc, id).get("slug")).isEqualTo("beta");

        // Changed protected values fail on both dry-run and real upsert with fieldErrors.
        byte[] tamperedCsv = """
                Code,Title,Slug,Discount
                IP-1,Gamma,spoofed,15
                """.getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            ImportResult refused = catalogImport.importCatalog(productDesc, tamperedCsv, null, mapping,
                    CatalogImportMode.UPSERT_BY_CODE, dryRun, clerk);
            assertThat(refused.updated()).isZero();
            assertThat(refused.errors()).singleElement().satisfies(error -> {
                assertThat(error.fieldErrors()).containsKeys("slug", "discount");
            });
        }
        assertThat(catalogQuery.get(clerk, productDesc, id).get("title")).isEqualTo("Beta");

        // Manager can update discount via import, while @Attribute(readOnly = true) slug remains locked.
        byte[] managerCsv = """
                Code,Title,Discount
                IP-1,Gamma,15
                """.getBytes(StandardCharsets.UTF_8);
        ImportResult allowed = catalogImport.importCatalog(productDesc, managerCsv, null,
                Map.of("code", "Code", "title", "Title", "discount", "Discount"),
                CatalogImportMode.UPSERT_BY_CODE, false, manager);
        assertThat(allowed.updated()).isEqualTo(1);
        assertThat((BigDecimal) catalogQuery.get(manager, productDesc, id).get("discount"))
                .isEqualByComparingTo("15");
    }

    @Test
    @SuppressWarnings("unchecked")
    void documentImportEnforcesTabularFieldWritePolicy() {
        byte[] createCsv = """
                Number,Date,Note,Qty,Price,Amount
                IO-1,2026-06-04T10:00,Initial,3,999,5
                """.getBytes(StandardCharsets.UTF_8);
        Map<String, String> mapping = Map.of(
                "number", "Number",
                "date", "Date",
                "note", "Note",
                "items.quantity", "Qty",
                "items.price", "Price",
                "items.amount", "Amount");

        ImportResult created = documentImport.importDocuments(orderDesc, createCsv, null, mapping,
                DocumentImportMode.CREATE_ONLY, false, false, "Number", clerk);
        assertThat(created.created()).isEqualTo(1);
        assertThat(created.errors()).isEmpty();

        UUID docId = stack.jdbi().withHandle(h -> h.createQuery(
                        "SELECT _id FROM " + orderDesc.tableName() + " WHERE _number = 'IO-1'")
                .mapTo(UUID.class).one());
        List<Map<String, Object>> lines = (List<Map<String, Object>>) documentQuery.get(clerk, orderDesc, docId)
                .get("items");
        assertThat((BigDecimal) lines.getFirst().get("price")).isEqualByComparingTo("10");
        assertThat((BigDecimal) lines.getFirst().get("amount")).isEqualByComparingTo("30");

        byte[] tamperedCsv = """
                Number,Date,Note,Qty,Price,Amount
                IO-1,2026-06-04T10:00,Updated,4,55,40
                """.getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            ImportResult refused = documentImport.importDocuments(orderDesc, tamperedCsv, null, mapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Number", clerk);
            assertThat(refused.updated()).isZero();
            assertThat(refused.errors()).singleElement().satisfies(error ->
                    assertThat(error.fieldErrors()).containsKeys("items[0].price", "items[0].amount"));
        }

        byte[] managerCsv = """
                Number,Date,Note,Qty,Price
                IO-1,2026-06-04T10:00,Updated,4,25
                """.getBytes(StandardCharsets.UTF_8);
        ImportResult allowed = documentImport.importDocuments(orderDesc, managerCsv, null,
                Map.of("number", "Number", "date", "Date", "note", "Note",
                        "items.quantity", "Qty", "items.price", "Price"),
                DocumentImportMode.UPSERT_BY_NUMBER, false, false, "Number", manager);
        assertThat(allowed.updated()).isEqualTo(1);
        List<Map<String, Object>> updatedLines = (List<Map<String, Object>>) documentQuery.get(manager, orderDesc, docId)
                .get("items");
        assertThat((BigDecimal) updatedLines.getFirst().get("price")).isEqualByComparingTo("25");
        assertThat((BigDecimal) updatedLines.getFirst().get("amount")).isEqualByComparingTo("100");
    }
}
