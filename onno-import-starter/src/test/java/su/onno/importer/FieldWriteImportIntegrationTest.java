package su.onno.importer;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
import su.onno.lifecycle.OnFillingHandler;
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
import su.onno.security.SecretRedactor;
import su.onno.service.AccessService;
import su.onno.service.CatalogCommandService;
import su.onno.service.CatalogQueryService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.TestEntityStore;
import su.onno.service.WebProperties;
import su.onno.validation.ValidationException;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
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
    public static class Product extends CatalogObject implements OnFillingHandler, BeforeWriteHandler {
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
        public void onFilling() {
            if ("Broken filling".equals(title)) throw new ValidationException("Filling failed", "title");
            if ("Filled code".equals(title)) setCode("IP-FILLED");
        }

        @Override
        public void beforeWrite() {
            if ("Needs code".equals(title) || "Filled code".equals(title)) {
                this.slug = getCode().toLowerCase();
                return;
            }
            this.slug = title == null ? null : title.toLowerCase();
        }
    }

    @Document(name = "ImpOrders", numberPrefix = "IO-")
    @SuppressWarnings("unused")
    public static class Order extends DocumentObject implements OnFillingHandler, BeforeWriteHandler {
        @Attribute
        private String note;
        @TabularSection(name = "items")
        private List<OrderLine> items = new ArrayList<>();

        @Override
        public void onFilling() {
            if ("Row from filling".equals(note)) items.add(new OrderLine());
        }

        @Override
        public void beforeWrite() {
            if ("Row from write".equals(note)) items.add(new OrderLine());
            if ("Unfilled".equals(note)) return;
            if ("Needs number".equals(note) && (getNumber() == null || getNumber().isEmpty())) return;
            boolean usesRowId = "Needs row id".equals(note) || "Row from filling".equals(note);
            for (OrderLine line : items) {
                if (usesRowId) {
                    if (line.getId() == null) continue;
                    line.source = line.getId().toString();
                }
                line.amount = line.quantity.multiply(line.price);
            }
        }
    }

    @SuppressWarnings("unused")
    public static class OrderLine extends TabularSectionRow {
        @Attribute
        private String sku;
        @Attribute(secret = true)
        private String lineSecret;
        @Attribute
        private BigDecimal quantity = BigDecimal.ONE;
        @Attribute
        private BigDecimal price = BigDecimal.TEN;
        @Attribute(readOnly = true, required = true)
        private BigDecimal amount;
        @Attribute(readOnly = true, required = true)
        private String source = "server";
    }

    private static final RoleGrants GRANTS = RoleGrants.of(AppRole.class)
            .role(AppRole.CLERK, r -> r.write(Product.class, Order.class))
            .role(AppRole.MANAGER, r -> r.write(Product.class, Order.class));

    private TestEntityStore.Stack stack;
    private CatalogDescriptor productDesc;
    private DocumentDescriptor orderDesc;
    private CatalogCsvImportService catalogImport;
    private DocumentCsvImportService documentImport;
    private DocumentCommandService documentCommands;
    private CatalogQueryService catalogQuery;
    private DocumentQueryService documentQuery;
    private AtomicInteger numberCalls;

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

        numberCalls = new AtomicInteger();
        NumberGenerator numbers = new NumberGenerator() {
            @Override
            public String nextNumber(String entity, int length) {
                return "IO-" + numberCalls.incrementAndGet();
            }

            @Override
            public String nextCode(String entity, int length) {
                return "IP-" + numberCalls.incrementAndGet();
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
        documentCommands = new DocumentCommandService(registry, stack.jdbi(), new WebProperties(),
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
        Object rowId = lines.getFirst().get("_id");

        byte[] tamperedCsv = """
                Number,Date,Note,Line ID,Qty,Price,Amount
                IO-1,2026-06-04T10:00,Updated,%s,4,55,40
                """.formatted(rowId).getBytes(StandardCharsets.UTF_8);
        var updateMapping = new HashMap<>(mapping);
        updateMapping.put("items.id", "Line ID");
        for (boolean dryRun : List.of(true, false)) {
            ImportResult refused = documentImport.importDocuments(orderDesc, tamperedCsv, null, updateMapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Number", clerk);
            assertThat(refused.updated()).isZero();
            assertThat(refused.errors()).singleElement().satisfies(error ->
                    assertThat(error.fieldErrors()).containsKeys("items[0].price", "items[0].amount"));
        }

        byte[] managerCsv = """
                Number,Date,Note,Line ID,Qty,Price
                IO-1,2026-06-04T10:00,Updated,%s,4,25
                """.formatted(rowId).getBytes(StandardCharsets.UTF_8);
        ImportResult allowed = documentImport.importDocuments(orderDesc, managerCsv, null,
                Map.of("number", "Number", "date", "Date", "note", "Note",
                        "items.id", "Line ID", "items.quantity", "Qty", "items.price", "Price"),
                DocumentImportMode.UPSERT_BY_NUMBER, false, false, "Number", manager);
        assertThat(allowed.updated()).isEqualTo(1);
        List<Map<String, Object>> updatedLines = (List<Map<String, Object>>) documentQuery.get(manager, orderDesc, docId)
                .get("items");
        assertThat((BigDecimal) updatedLines.getFirst().get("price")).isEqualByComparingTo("25");
        assertThat((BigDecimal) updatedLines.getFirst().get("amount")).isEqualByComparingTo("100");
    }

    @Test
    void reorderedCsvRequiresRowIdsAndKeepsProtectedPricesWithTheirRows() {
        var original = """
                Number,Date,Note,SKU,Qty,Price
                IO-2,2026-06-04T10:00,Initial,A,1,10
                IO-2,2026-06-04T10:00,Initial,B,1,20
                """;
        var created = documentImport.importDocuments(orderDesc, original.getBytes(StandardCharsets.UTF_8), null,
                Map.of("number", "Number", "date", "Date", "note", "Note", "items.sku", "SKU",
                        "items.quantity", "Qty", "items.price", "Price"),
                DocumentImportMode.CREATE_ONLY, false, false, "Number", manager);
        assertThat(created.created()).isOne();
        UUID id = orderId("IO-2");
        var originalItems = storedItems(id);
        Object rowA = originalItems.getFirst().get("_id");
        Object rowB = originalItems.getLast().get("_id");
        var mapping = Map.of("number", "Number", "note", "Note", "items.sku", "SKU", "items.quantity", "Qty");
        var idMapping = new HashMap<>(mapping);
        idMapping.put("items.id", "Line ID");

        var unidentified = """
                Number,Note,Line ID,SKU,Qty
                IO-2,Updated,,B,1
                IO-2,Updated,,A,1
                """.getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            for (var attemptedMapping : List.of(mapping, idMapping)) {
                var refused = documentImport.importDocuments(orderDesc, unidentified, null, attemptedMapping,
                        DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Number", clerk);
                assertThat(refused.updated()).isZero();
                assertThat(refused.errors()).singleElement().satisfies(error ->
                        assertThat(error.fieldErrors()).containsKeys("items[0].id", "items[1].id"));
            }
        }
        assertThat(documentQuery.get(clerk, orderDesc, id)).containsEntry("note", "Initial");
        assertThat(storedItems(id)).isEqualTo(originalItems);

        var duplicateId = """
                Number,Note,Line ID,SKU,Qty
                IO-2,Updated,%s,B,1
                IO-2,Updated,%s,A,1
                """.formatted(rowB, rowB).getBytes(StandardCharsets.UTF_8);
        var duplicate = documentImport.importDocuments(orderDesc, duplicateId, null, idMapping,
                DocumentImportMode.UPSERT_BY_NUMBER, false, false, "Number", clerk);
        assertThat(duplicate.updated()).isZero();
        assertThat(duplicate.errors()).singleElement().satisfies(error ->
                assertThat(error.fieldErrors()).containsKey("items[1].id"));
        assertThat(storedItems(id)).isEqualTo(originalItems);

        var identified = """
                Number,Note,Line ID,SKU,Qty
                IO-2,Updated,%s,B,1
                IO-2,Updated,%s,A,1
                """.formatted(rowB, rowA).getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            var accepted = documentImport.importDocuments(orderDesc, identified, null, idMapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Number", clerk);
            assertThat(accepted.updated()).isOne();
            assertThat(accepted.errors()).isEmpty();
            if (dryRun) assertThat(storedItems(id)).isEqualTo(originalItems);
        }
        var reordered = storedItems(id);
        assertThat(reordered).extracting(row -> row.get("_id")).containsExactly(rowB, rowA);
        assertThat(reordered).extracting(row -> row.get("sku")).containsExactly("B", "A");
        assertThat((BigDecimal) reordered.getFirst().get("price")).isEqualByComparingTo("20");
        assertThat((BigDecimal) reordered.getLast().get("price")).isEqualByComparingTo("10");

        var blankSection = """
                Number,Note,Line ID,SKU,Qty
                IO-2,Header only,,,
                """.getBytes(StandardCharsets.UTF_8);
        var headerOnly = documentImport.importDocuments(orderDesc, blankSection, null, idMapping,
                DocumentImportMode.UPSERT_BY_NUMBER, false, false, "Number", clerk);
        assertThat(headerOnly.updated()).isOne();
        assertThat(documentQuery.get(clerk, orderDesc, id)).containsEntry("note", "Header only");
        assertThat(storedItems(id)).isEqualTo(reordered);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void upsertRefusesEveryGroupThatWouldPartiallyReplaceTheSameSection(boolean grouping) {
        UUID id = createTwoLineOrder();
        var original = storedItems(id);
        var csv = """
                Number,Group,Note,Line ID,SKU,Qty
                IO-SPLIT,one,Changed,%s,B,4
                IO-OTHER,other,Independent,,C,2
                IO-SPLIT,two,Changed,%s,A,3
                """.formatted(original.getLast().get("_id"), original.getFirst().get("_id"))
                .getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of("_number", "Number", "note", "Note", "items.id", "Line ID",
                "items.sku", "SKU", "items.quantity", "Qty");

        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, mapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, grouping ? "Group" : null, clerk);
            assertThat(result.totalRows()).isEqualTo(3);
            assertThat(result.updated()).isZero();
            assertThat(result.created()).isOne();
            assertThat(result.errors()).extracting(ImportRowError::row).containsExactly(1, 3);
            assertThat(result.errors()).allSatisfy(error -> assertThat(error.fieldErrors()).containsKey("items"));
            assertThat(storedItems(id)).isEqualTo(original);
            assertThat(documentQuery.get(clerk, orderDesc, id)).containsEntry("note", "Initial");
        }
        assertThat(storedItems(orderId("IO-OTHER"))).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"number", "_number"})
    void upsertRejectsMixedNumbersAndOverlappingGroupsBeforeEitherCanWrite(String numberField) {
        UUID firstId = createTwoLineOrder();
        UUID secondId = createTwoLineOrder("IO-OTHER");
        var firstItems = storedItems(firstId);
        var secondItems = storedItems(secondId);
        var csv = """
                Number,Batch,Line ID,SKU,Qty
                IO-OTHER,partial,%s,B,4
                IO-INDEPENDENT,separate,,X,1
                IO-SPLIT,mixed,%s,A,3
                IO-OTHER,mixed,%s,A,3
                ,separate,,Y,2
                """.formatted(secondItems.getLast().get("_id"), firstItems.getFirst().get("_id"),
                        secondItems.getFirst().get("_id")).getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of(numberField, "Number", "items.id", "Line ID",
                "items.sku", "SKU", "items.quantity", "Qty");

        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, mapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Batch", clerk);
            assertThat(result.created()).isOne();
            assertThat(result.updated()).isZero();
            assertThat(result.errors()).extracting(ImportRowError::row).containsExactly(1, 3);
            assertThat(result.errors().getFirst().fieldErrors()).containsOnlyKeys("items");
            assertThat(result.errors().getLast().fieldErrors()).containsOnlyKeys("number", "items");
            assertThat(storedItems(firstId)).isEqualTo(firstItems);
            assertThat(storedItems(secondId)).isEqualTo(secondItems);
        }
        assertThat(storedItems(orderId("IO-INDEPENDENT"))).extracting(row -> row.get("sku")).containsExactly("X", "Y");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void upsertRejectsOverlapWhenAForeignRowIdHasNoNumber(boolean includeNumberOnHeaderOnlyRow) {
        UUID firstId = createTwoLineOrder();
        UUID secondId = createTwoLineOrder("IO-OTHER");
        var firstItems = storedItems(firstId);
        var secondItems = storedItems(secondId);
        var csv = """
                Number,Batch,Line ID,SKU,Qty
                IO-OTHER,partial,%s,B,4
                IO-INDEPENDENT,separate,,X,1
                IO-SPLIT,mixed,%s,A,3
                %s,mixed,%s,A,3
                """.formatted(secondItems.getLast().get("_id"), firstItems.getFirst().get("_id"),
                        includeNumberOnHeaderOnlyRow ? "IO-OTHER,mixed,,,\n" : "",
                        secondItems.getFirst().get("_id")).getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of("number", "Number", "items.id", "Line ID",
                "items.sku", "SKU", "items.quantity", "Qty");

        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, mapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Batch", clerk);
            assertThat(result.created()).isOne();
            assertThat(result.updated()).isZero();
            assertThat(result.errors()).extracting(ImportRowError::row).containsExactly(1, 3);
            assertThat(result.errors().getFirst().fieldErrors()).containsOnlyKeys("items");
            assertThat(result.errors().getLast().fieldErrors()).containsKey("items");
            if (includeNumberOnHeaderOnlyRow) {
                assertThat(result.errors().getLast().fieldErrors()).containsKey("number");
            }
            assertThat(storedItems(firstId)).isEqualTo(firstItems);
            assertThat(storedItems(secondId)).isEqualTo(secondItems);
        }
        assertThat(storedItems(orderId("IO-INDEPENDENT"))).hasSize(1);
    }

    @Test
    void upsertRefusesRowsWithOnlyIdsEvenWhenBusinessColumnsAreMapped() {
        UUID id = createTwoLineOrder();
        var original = storedItems(id);
        var csv = """
                Number,Line ID,SKU,Qty
                IO-SPLIT,%s,,
                IO-SPLIT,%s,,
                """.formatted(original.getFirst().get("_id"), original.getLast().get("_id"))
                .getBytes(StandardCharsets.UTF_8);
        var idOnly = Map.of("number", "Number", "items.id", "Line ID");
        var mappedBlanks = Map.of("number", "Number", "items.id", "Line ID",
                "items.sku", "SKU", "items.quantity", "Qty");

        for (boolean dryRun : List.of(true, false)) {
            for (var mapping : List.of(idOnly, mappedBlanks)) {
                var result = documentImport.importDocuments(orderDesc, csv, null, mapping,
                        DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Number", clerk);
                assertThat(result.updated()).isZero();
                assertThat(result.errors()).singleElement().satisfies(error ->
                        assertThat(error.fieldErrors()).containsOnlyKeys("items[0].id", "items[1].id"));
                assertThat(storedItems(id)).isEqualTo(original);
            }
        }
    }

    @Test
    void aPopulatedPriceOnlyCountsAsEditableDataForARoleThatCanWriteIt() {
        UUID id = createTwoLineOrder();
        var original = storedItems(id);
        var csv = """
                Number,Line ID,Price
                IO-SPLIT,%s,10
                IO-SPLIT,%s,20
                """.formatted(original.getFirst().get("_id"), original.getLast().get("_id"))
                .getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of("number", "Number", "items.id", "Line ID", "items.price", "Price");

        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, mapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Number", clerk);
            assertThat(result.updated()).isZero();
            assertThat(result.errors()).singleElement().satisfies(error ->
                    assertThat(error.fieldErrors()).containsOnlyKeys("items[0].id", "items[1].id"));
            assertThat(storedItems(id)).isEqualTo(original);
        }

        var managerPreview = documentImport.importDocuments(orderDesc, csv, null, mapping,
                DocumentImportMode.UPSERT_BY_NUMBER, true, false, "Number", manager);
        assertThat(managerPreview.errors()).isEmpty();
        assertThat(managerPreview.updated()).isOne();
        assertThat(storedItems(id)).isEqualTo(original);
    }

    @Test
    void aSecretSetMarkerDoesNotCountAsEditableDataInASecretColumn() {
        UUID id = createTwoLineOrder();
        var original = storedItems(id);
        var csv = """
                Number,Line ID,Value
                IO-SPLIT,%s,%s
                IO-SPLIT,%s,%s
                """.formatted(original.getFirst().get("_id"), SecretRedactor.SET,
                        original.getLast().get("_id"), SecretRedactor.SET).getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of("number", "Number", "items.id", "Line ID", "items.lineSecret", "Value");

        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, mapping,
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, "Number", clerk);
            assertThat(result.updated()).isZero();
            assertThat(result.errors()).singleElement().satisfies(error ->
                    assertThat(error.fieldErrors()).containsOnlyKeys("items[0].id", "items[1].id"));
            assertThat(storedItems(id)).isEqualTo(original);
        }

        var ordinaryText = documentImport.importDocuments(orderDesc, csv, null,
                Map.of("number", "Number", "items.id", "Line ID", "items.sku", "Value"),
                DocumentImportMode.UPSERT_BY_NUMBER, true, false, "Number", clerk);
        assertThat(ordinaryText.errors()).isEmpty();
        assertThat(ordinaryText.updated()).isOne();
        assertThat(storedItems(id)).isEqualTo(original);
    }

    @ParameterizedTest
    @ValueSource(strings = {SecretRedactor.SET, "replacement-value", ""})
    void upsertPreservesMaskedSecretOrAppliesAnExplicitChange(String secretInput) {
        String oldSecret = "stored-value";
        UUID id = (UUID) documentCommands.create(orderDesc, Map.of(
                "number", "IO-SECRET-EDIT",
                "items", List.of(Map.of("sku", "A", "quantity", 3, "lineSecret", oldSecret))), manager).get("_id");
        var originalRow = storedItems(id).getFirst();
        assertThat(originalRow.get("line_secret")).isEqualTo(SecretRedactor.SET);
        var csv = """
                Number,Line ID,SKU,Qty,Secret
                IO-SECRET-EDIT,%s,A,4,%s
                """.formatted(originalRow.get("_id"), secretInput).getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of("number", "Number", "items.id", "Line ID", "items.sku", "SKU",
                "items.quantity", "Qty", "items.lineSecret", "Secret");

        var preview = documentImport.importDocuments(orderDesc, csv, null, mapping,
                DocumentImportMode.UPSERT_BY_NUMBER, true, false, null, clerk);
        assertThat(preview.errors()).isEmpty();
        assertThat(preview.updated()).isOne();
        assertThat(stack.store().find(Order.class, id).items.getFirst().lineSecret).isEqualTo(oldSecret);

        var written = documentImport.importDocuments(orderDesc, csv, null, mapping,
                DocumentImportMode.UPSERT_BY_NUMBER, false, false, null, clerk);
        assertThat(written.errors()).isEmpty();
        assertThat(written.updated()).isOne();
        var savedRow = stack.store().find(Order.class, id).items.getFirst();
        String expectedSecret = switch (secretInput) {
            case SecretRedactor.SET -> oldSecret;
            case "" -> null;
            default -> secretInput;
        };
        assertThat(savedRow.getId()).isEqualTo(originalRow.get("_id"));
        assertThat(savedRow.quantity).isEqualByComparingTo("4");
        assertThat(savedRow.lineSecret).isEqualTo(expectedSecret);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void dryRunAssignsNewTabularRowIdsBeforeTheWriteHook(boolean update) {
        String number = "IO-ROW-ID";
        UUID existingId = update ? (UUID) documentCommands.create(orderDesc,
                Map.of("number", number), clerk).get("_id") : null;
        var mode = update ? DocumentImportMode.UPSERT_BY_NUMBER : DocumentImportMode.CREATE_ONLY;
        var csv = "Number,Note,SKU,Qty\nIO-ROW-ID,Needs row id,A,3\n".getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of("number", "Number", "note", "Note", "items.sku", "SKU", "items.quantity", "Qty");

        var form = documentCommands.validate(orderDesc, existingId,
                Map.of("number", number, "note", "Needs row id",
                        "items", List.of(Map.of("sku", "A", "quantity", 3))), clerk);
        assertThat(form).containsEntry("valid", true);
        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, mapping, mode, dryRun, false, null, clerk);
            assertThat(result.errors()).isEmpty();
            assertThat(result.deferredRows()).isEmpty();
            assertThat(result.created()).isEqualTo(update ? 0 : 1);
            assertThat(result.updated()).isEqualTo(update ? 1 : 0);
            if (dryRun && update) assertThat(storedItems(existingId)).isEmpty();
            if (dryRun && !update) assertThat(documentQuery.count(clerk, orderDesc)).isZero();
        }
        assertThat(storedItems(orderId(number))).singleElement().satisfies(row -> {
            assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("30");
            assertThat(row.get("source")).isEqualTo(row.get("_id").toString());
        });
    }

    @Test
    void dryRunAssignsIdsToRowsAddedByOnFilling() {
        var csv = "Number,Note\nIO-ROW-FILLING,Row from filling\n".getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, Map.of("number", "Number", "note", "Note"),
                    DocumentImportMode.CREATE_ONLY, dryRun, false, null, clerk);
            assertThat(result.errors()).isEmpty();
            assertThat(result.created()).isOne();
        }
        assertThat(storedItems(orderId("IO-ROW-FILLING"))).singleElement().satisfies(row ->
                assertThat(row.get("source")).isEqualTo(row.get("_id").toString()));
    }

    @Test
    void rowsAddedByBeforeWriteArePersistedWithIdsAndKeepExistingProtectedRows() {
        String number = "IO-HOOK";
        UUID id = createTwoLineOrder(number);
        var original = storedItems(id);
        var csv = "Number,Note\nIO-HOOK,Row from write\n".getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, Map.of("number", "Number", "note", "Note"),
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, null, clerk);
            assertThat(result.errors()).isEmpty();
            assertThat(result.updated()).isOne();
            if (dryRun) assertThat(storedItems(id)).isEqualTo(original);
        }
        var rows = storedItems(id);
        assertThat(rows).hasSize(3);
        assertThat(rows).extracting(row -> row.get("_id")).doesNotContainNull().doesNotHaveDuplicates()
                .startsWith(original.getFirst().get("_id"), original.getLast().get("_id"));
        assertThat((BigDecimal) rows.getLast().get("amount")).isEqualByComparingTo("10");
    }

    @Test
    void dryRunDefersNumberDependentChecksWithoutConsumingACodeOrNumber() throws Exception {
        var documentCsv = "Note,SKU,Qty\nNeeds number,A,3\n".getBytes(StandardCharsets.UTF_8);
        var documentMapping = Map.of("note", "Note", "items.sku", "SKU", "items.quantity", "Qty");
        var productCsv = "Title\nNeeds code\nFilled code\n".getBytes(StandardCharsets.UTF_8);
        var productMapping = Map.of("title", "Title");

        var documentPreview = documentImport.importDocuments(orderDesc, documentCsv, null, documentMapping,
                DocumentImportMode.CREATE_ONLY, true, true, null, clerk);
        assertThat(documentPreview.deferredRows()).containsExactly(1);
        assertThat(documentPreview.errors()).isEmpty();
        assertThat(documentPreview.created()).isZero();
        assertThat(documentPreview.posted()).isZero();
        var json = new ObjectMapper();
        assertThat(json.readTree(json.writeValueAsBytes(documentPreview)).at("/deferredRows/0").asInt()).isOne();
        var productPreview = catalogImport.importCatalog(productDesc, productCsv, null, productMapping,
                CatalogImportMode.CREATE_ONLY, true, clerk);
        assertThat(productPreview.deferredRows()).containsExactly(1);
        assertThat(productPreview.errors()).isEmpty();
        assertThat(productPreview.created()).isOne(); // The second row gets a code from onFilling.
        assertThat(numberCalls).hasValue(0);
        assertThat(documentQuery.count(clerk, orderDesc)).isZero();
        assertThat(catalogQuery.count(clerk, productDesc)).isZero();

        var documentWritten = documentImport.importDocuments(orderDesc, documentCsv, null, documentMapping,
                DocumentImportMode.CREATE_ONLY, false, false, null, clerk);
        var productWritten = catalogImport.importCatalog(productDesc, productCsv, null, productMapping,
                CatalogImportMode.CREATE_ONLY, false, clerk);
        assertThat(documentWritten.deferredRows()).isEmpty();
        assertThat(documentWritten.errors()).isEmpty();
        assertThat(documentWritten.created()).isOne();
        assertThat(json.readTree(json.writeValueAsBytes(documentWritten)).has("deferredRows")).isFalse();
        assertThat(storedItems(orderId("IO-IO-1"))).singleElement().satisfies(row ->
                assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("30"));
        assertThat(productWritten.deferredRows()).isEmpty();
        assertThat(productWritten.errors()).isEmpty();
        assertThat(productWritten.created()).isEqualTo(2);
        assertThat(numberCalls).hasValue(2);
    }

    @Test
    void headerOnlyUpsertPreservesLegacyWhitespaceInRequiredTabularField() {
        UUID id = createTwoLineOrder();
        String table = orderDesc.tabularSections().getFirst().tableName();
        stack.jdbi().useHandle(h -> h.execute("UPDATE " + table + " SET source = ' '"));
        var original = storedItems(id);
        assertThat(original).extracting(row -> row.get("source")).containsExactly(" ", " ");

        var csv = "Number,Note\nIO-SPLIT,Renamed\n".getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, Map.of("number", "Number", "note", "Note"),
                    DocumentImportMode.UPSERT_BY_NUMBER, dryRun, false, null, clerk);
            assertThat(result.errors()).isEmpty();
            assertThat(result.updated()).isOne();
            assertThat(storedItems(id)).isEqualTo(original);
        }
        assertThat(documentQuery.get(clerk, orderDesc, id)).containsEntry("note", "Renamed");
    }

    @Test
    void dryRunReportsCrashingHooksAndContinuesWithOtherDocuments() {
        var csv = """
                Number,SKU,Qty
                IO-CRASH,A,
                IO-OK,B,2
                """.getBytes(StandardCharsets.UTF_8);
        var mapping = Map.of("number", "Number", "items.sku", "SKU", "items.quantity", "Qty");

        for (boolean dryRun : List.of(true, false)) {
            var result = documentImport.importDocuments(orderDesc, csv, null, mapping,
                    DocumentImportMode.CREATE_ONLY, dryRun, false, null, clerk);
            assertThat(result.created()).isOne();
            assertThat(result.failed()).isOne();
            assertThat(result.errors()).extracting(ImportRowError::row).containsExactly(1);
            assertThat(result.deferredRows()).isEmpty();
        }
        assertThat(documentQuery.count(clerk, orderDesc)).isOne();
        assertThat(storedItems(orderId("IO-OK"))).hasSize(1);
    }

    @Test
    void automaticNumberingDoesNotDeferErrorsAlreadyDetected() {
        var productCsv = "Title\nBroken filling\n".getBytes(StandardCharsets.UTF_8);
        var documentCsv = "SKU,Qty\nA,invalid\n".getBytes(StandardCharsets.UTF_8);

        for (boolean dryRun : List.of(true, false)) {
            var products = catalogImport.importCatalog(productDesc, productCsv, null, Map.of("title", "Title"),
                    CatalogImportMode.CREATE_ONLY, dryRun, clerk);
            assertThat(products.errors()).singleElement().satisfies(error ->
                    assertThat(error.fieldErrors()).containsEntry("title", List.of("Filling failed")));
            assertThat(products.deferredRows()).isEmpty();
            var documents = documentImport.importDocuments(orderDesc, documentCsv, null,
                    Map.of("items.sku", "SKU", "items.quantity", "Qty"),
                    DocumentImportMode.CREATE_ONLY, dryRun, false, null, clerk);
            assertThat(documents.errors()).singleElement().satisfies(error ->
                    assertThat(error.fieldErrors()).containsKey("items[0].quantity"));
            assertThat(documents.deferredRows()).isEmpty();
        }
        assertThat(numberCalls).hasValue(0);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void dryRunAndWriteValidateRequiredProtectedValuesAfterHooks(boolean update) {
        var number = update ? "IO-4" : "IO-3";
        var mode = update ? DocumentImportMode.UPSERT_BY_NUMBER : DocumentImportMode.CREATE_ONLY;
        if (update) {
            var initial = "Number,Note\n" + number + ",Initial\n";
            var created = documentImport.importDocuments(orderDesc, initial.getBytes(StandardCharsets.UTF_8), null,
                    Map.of("number", "Number", "note", "Note"), DocumentImportMode.CREATE_ONLY,
                    false, false, "Number", clerk);
            assertThat(created.created()).isOne();
        }

        var csv = """
                Number,Date,Note,SKU,Qty
                %s,2026-06-04T10:00,Unfilled,A,3
                """.formatted(number);
        var mapping = Map.of("number", "Number", "date", "Date", "note", "Note",
                "items.sku", "SKU", "items.quantity", "Qty");
        for (boolean dryRun : List.of(true, false)) {
            var refused = documentImport.importDocuments(orderDesc, csv.getBytes(StandardCharsets.UTF_8), null,
                    mapping, mode, dryRun, false, "Number", clerk);
            assertThat(refused.created()).isZero();
            assertThat(refused.updated()).isZero();
            assertThat(refused.errors()).singleElement().satisfies(error ->
                    assertThat(error.fieldErrors()).containsEntry("items[0].amount", List.of("Amount is required")));
        }
        if (update) {
            UUID id = orderId(number);
            assertThat(documentQuery.get(clerk, orderDesc, id)).containsEntry("note", "Initial");
            assertThat(storedItems(id)).isEmpty();
        }

        var filled = csv.replace("Unfilled", "Filled").getBytes(StandardCharsets.UTF_8);
        for (boolean dryRun : List.of(true, false)) {
            var accepted = documentImport.importDocuments(orderDesc, filled, null,
                    mapping, mode, dryRun, false, "Number", clerk);
            assertThat(accepted.errors()).isEmpty();
            assertThat(accepted.created()).isEqualTo(update ? 0 : 1);
            assertThat(accepted.updated()).isEqualTo(update ? 1 : 0);
        }
        assertThat(storedItems(orderId(number))).singleElement().satisfies(row ->
                assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("30"));
    }

    private UUID createTwoLineOrder() {
        return createTwoLineOrder("IO-SPLIT");
    }

    private UUID createTwoLineOrder(String number) {
        var csv = """
                Number,Note,SKU,Qty,Price
                %s,Initial,A,3,10
                %s,Initial,B,4,20
                """.formatted(number, number).getBytes(StandardCharsets.UTF_8);
        var result = documentImport.importDocuments(orderDesc, csv, null,
                Map.of("number", "Number", "note", "Note", "items.sku", "SKU",
                        "items.quantity", "Qty", "items.price", "Price"),
                DocumentImportMode.CREATE_ONLY, false, false, "Number", manager);
        assertThat(result.errors()).isEmpty();
        assertThat(result.created()).isOne();
        return orderId(number);
    }

    private UUID orderId(String number) {
        return stack.jdbi().withHandle(h -> h.createQuery(
                        "SELECT _id FROM " + orderDesc.tableName() + " WHERE _number = :number")
                .bind("number", number).mapTo(UUID.class).one());
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> storedItems(UUID id) {
        return (List<Map<String, Object>>) documentQuery.get(clerk, orderDesc, id).get("items");
    }
}
