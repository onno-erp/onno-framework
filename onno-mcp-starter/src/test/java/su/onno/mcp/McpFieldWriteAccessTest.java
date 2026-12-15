package su.onno.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.modelcontextprotocol.common.McpTransportContext;
import io.modelcontextprotocol.json.jackson2.JacksonMcpJsonMapper;
import io.modelcontextprotocol.server.McpServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.server.McpSyncServerExchange;
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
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
import su.onno.security.SecretCipher;
import su.onno.service.AccessService;
import su.onno.service.CatalogCommandService;
import su.onno.service.CatalogQueryService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.RegisterQueryService;
import su.onno.service.TestEntityStore;
import su.onno.service.WebProperties;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * End-to-end verification that MCP {@code create_*} and {@code update_*} enforce
 * {@link Attribute#readOnly()} and {@link FieldWritePolicy} through the shared command path.
 */
class McpFieldWriteAccessTest {

    enum AppRole implements RoleKey { CLERK, MANAGER }

    @Catalog(name = "McpProducts", codePrefix = "MP-")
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

    @Document(name = "McpOrders", numberPrefix = "MO-")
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
    private CatalogQueryService catalogQuery;
    private DocumentQueryService documentQuery;
    private MetadataToolFactory tools;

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
                return "MO-" + seq.incrementAndGet();
            }

            @Override
            public String nextCode(String entity, int length) {
                return "MP-" + seq.incrementAndGet();
            }
        };
        AccessService access = new AccessService(registry, GRANTS);
        FieldWriteAccess fieldWrites = new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(Product.class, f -> f.field(Product::getDiscount).editableBy(AppRole.MANAGER)),
                FieldWritePolicy.of(Order.class, f -> f.field("items.price").editableBy(AppRole.MANAGER))
        ), GRANTS);

        stack = TestEntityStore.builder(ds, registry).numbers(numbers).cipher(new SecretCipher(null)).build();
        catalogQuery = new CatalogQueryService(registry, stack.jdbi());
        documentQuery = new DocumentQueryService(registry, stack.jdbi());
        CatalogCommandService catalogCommands = new CatalogCommandService(registry, stack.jdbi(), new WebProperties(),
                catalogQuery, access, stack.store(), fieldWrites);
        DocumentCommandService documentCommands = new DocumentCommandService(registry, stack.jdbi(), new WebProperties(),
                null, documentQuery, access, stack.store(), fieldWrites);

        OnnoMcpProperties props = new OnnoMcpProperties();
        props.setWritesEnabled(true);
        tools = new MetadataToolFactory(registry, null, access, catalogQuery, documentQuery,
                mock(RegisterQueryService.class), catalogCommands, documentCommands, props,
                new WebProperties(), new JacksonMcpJsonMapper(new ObjectMapper().findAndRegisterModules()));
    }

    @AfterEach
    void tearDown() {
        stack.close();
    }

    @Test
    @SuppressWarnings("unchecked")
    void mcpCreateAndUpdateEnforceCatalogAndDocumentFieldLocks() {
        CallToolResult createdProduct = call(clerk, "create_catalog", Map.of(
                "name", "McpProducts",
                "values", Map.of("title", "Widget", "slug", "spoofed", "discount", 50)));
        assertThat(createdProduct.isError()).isFalse();
        UUID productId = idOf(createdProduct);
        Map<String, Object> storedProduct = catalogQuery.get(clerk, productDesc, productId);
        assertThat(storedProduct.get("slug")).isEqualTo("widget");
        assertThat((BigDecimal) storedProduct.get("discount")).isEqualByComparingTo("0");

        CallToolResult rejectedCatalog = call(clerk, "update_catalog", Map.of(
                "name", "McpProducts",
                "id", productId.toString(),
                "values", Map.of("title", "Changed", "slug", "spoofed", "discount", 15)));
        assertThat(rejectedCatalog.isError()).isTrue();
        Map<String, Object> catalogErrors = (Map<String, Object>) ((Map<?, ?>) rejectedCatalog.structuredContent())
                .get("fieldErrors");
        assertThat(catalogErrors).containsKeys("slug", "discount");

        CallToolResult allowedCatalog = call(manager, "update_catalog", Map.of(
                "name", "McpProducts",
                "id", productId.toString(),
                "values", Map.of("title", "Widget", "slug", "widget", "discount", 15)));
        assertThat(allowedCatalog.isError()).isFalse();
        assertThat((BigDecimal) catalogQuery.get(manager, productDesc, productId).get("discount"))
                .isEqualByComparingTo("15");

        CallToolResult createdOrder = call(clerk, "create_document", Map.of(
                "name", "McpOrders",
                "values", Map.of("note", "Initial", "items", List.of(
                        Map.of("quantity", 2, "price", 999, "amount", 1)))));
        assertThat(createdOrder.isError()).isFalse();
        UUID orderId = idOf(createdOrder);
        List<Map<String, Object>> lines = (List<Map<String, Object>>) documentQuery.get(clerk, orderDesc, orderId)
                .get("items");
        Object rowId = lines.getFirst().get("_id");
        assertThat((BigDecimal) lines.getFirst().get("price")).isEqualByComparingTo("10");
        assertThat((BigDecimal) lines.getFirst().get("amount")).isEqualByComparingTo("20");

        CallToolResult rejectedOrder = call(clerk, "update_document", Map.of(
                "name", "McpOrders",
                "id", orderId.toString(),
                "values", Map.of("items", List.of(Map.of("id", rowId.toString(), "quantity", 3, "price", 25)))));
        assertThat(rejectedOrder.isError()).isTrue();
        Map<String, Object> orderErrors = (Map<String, Object>) ((Map<?, ?>) rejectedOrder.structuredContent())
                .get("fieldErrors");
        assertThat(orderErrors).containsKey("items[0].price");

        CallToolResult managerOrder = call(manager, "update_document", Map.of(
                "name", "McpOrders",
                "id", orderId.toString(),
                "values", Map.of("items", List.of(Map.of("id", rowId.toString(), "quantity", 3, "price", 25)))));
        assertThat(managerOrder.isError()).isFalse();
        List<Map<String, Object>> updatedLines = (List<Map<String, Object>>) documentQuery.get(manager, orderDesc, orderId)
                .get("items");
        assertThat((BigDecimal) updatedLines.getFirst().get("price")).isEqualByComparingTo("25");
        assertThat((BigDecimal) updatedLines.getFirst().get("amount")).isEqualByComparingTo("75");
    }

    @Test
    void updateDocumentRejectsMalformedRowsWithoutReplacingTheSection() {
        var created = call(clerk, "create_document", Map.of(
                "name", "McpOrders", "values", Map.of("items", List.of(Map.of("quantity", 2)))));
        assertThat(created.isError()).isFalse();
        UUID id = idOf(created);
        Object stored = documentQuery.get(clerk, orderDesc, id).get("items");

        var result = call(clerk, "update_document", Map.of("name", "McpOrders", "id", id.toString(),
                "values", Map.of("items", java.util.Collections.singletonList(null))));
        assertThat(result.isError()).isTrue();
        assertThat(((Map<?, ?>) result.structuredContent()).get("fieldErrors"))
                .isEqualTo(Map.of("items[0]", List.of("Expected a row object")));
        assertThat(documentQuery.get(clerk, orderDesc, id).get("items")).isEqualTo(stored);
    }

    private CallToolResult call(AccessSubject subject, String tool, Map<String, Object> args) {
        SyncToolSpecification spec = tools.build().stream()
                .filter(t -> t.tool().name().equals(tool)).findFirst().orElseThrow();
        McpTransportContext transport = McpTransportContext.create(Map.of(McpPrincipalContext.SUBJECT_KEY, subject));
        McpSyncServerExchange exchange = mock(McpSyncServerExchange.class);
        when(exchange.transportContext()).thenReturn(transport);
        return spec.callHandler().apply(exchange, new CallToolRequest(tool, args));
    }

    private static UUID idOf(CallToolResult result) {
        Map<?, ?> root = (Map<?, ?>) result.structuredContent();
        Map<?, ?> record = (Map<?, ?>) root.get("result");
        Object id = record.containsKey("_id") ? record.get("_id") : record.get("id");
        return UUID.fromString(String.valueOf(id));
    }
}
