package su.onno.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import su.onno.access.RoleGrants;
import su.onno.access.RoleKey;
import su.onno.access.FieldWriteAccess;
import su.onno.access.FieldWritePolicy;

import su.onno.service.TestEntityStore;

import su.onno.service.AccessService;
import su.onno.service.CatalogCommandService;
import su.onno.service.CatalogQueryService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.EntityJsonRepresentation;
import su.onno.service.WebProperties;
import su.onno.access.AccessSubject;
import su.onno.access.RecordAccessPolicy;
import su.onno.access.RecordPolicies;
import su.onno.access.RecordScope;
import su.onno.access.Subject;
import su.onno.types.Ref;
import su.onno.annotations.Attribute;
import su.onno.annotations.Catalog;
import su.onno.annotations.Document;
import su.onno.annotations.Enumeration;
import su.onno.annotations.TabularSection;
import su.onno.lifecycle.BeforeWriteHandler;
import su.onno.lifecycle.AfterWriteHandler;
import su.onno.lifecycle.OnFillingHandler;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.EnumerationDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.CatalogObject;
import su.onno.model.DocumentObject;
import su.onno.model.TabularSectionRow;
import su.onno.numbering.NumberGenerator;
import su.onno.posting.PostingService;
import su.onno.rules.BusinessRule;
import su.onno.rules.HasBusinessRules;
import su.onno.schema.SchemaGenerator;
import su.onno.security.SecretCipher;
import su.onno.security.SecretRedactor;
import su.onno.validation.ValidationException;
import su.onno.validation.CheckRegistry;

import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.math.BigDecimal;
import java.security.Principal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Proves the generic command path runs the entity write lifecycle ({@code onFilling},
 * {@code beforeWrite}, {@link HasBusinessRules} rules) and persists fields a hook derives — the divergence
 * issue #158 reported between {@code repository.save(...)} (which ran the lifecycle) and
 * {@code POST/PUT /api/{catalogs,documents}}, which bound the body straight into SQL.
 */
class WriteLifecycleCommandServiceTest {

    enum TestRole implements RoleKey { ADMIN, MANAGER }

    private static final RoleGrants GRANTS = RoleGrants.of(TestRole.class)
            .role(TestRole.ADMIN, r -> r.write(LifecycleWidget.class)
                    .post(LifecycleOrder.class).unpost(LifecycleOrder.class));
    private static final ObjectMapper JSON = new ObjectMapper();

    @Enumeration(name = "Lifecycle Statuses")
    public enum LifecycleStatus { NEW, IN_PROGRESS, DONE }

    @Document(name = "LifecycleOrders", numberPrefix = "LO-")
    @SuppressWarnings({"unused", "FieldMayBeFinal", "FieldCanBeLocal", "MismatchedQueryAndUpdateOfCollection"}) // Reflective model fixture.
    public static class LifecycleOrder extends DocumentObject
            implements OnFillingHandler, BeforeWriteHandler, AfterWriteHandler, HasBusinessRules {
        static final AtomicInteger AFTER_WRITES = new AtomicInteger();
        @Attribute(length = 60) private String title;
        @Attribute private LifecycleStatus status;
        @Attribute(length = 60) private String derivedStatusName; // derived mirror of the enum
        @Attribute(length = 120) private String summary;    // derived from number + title
        @Attribute(readOnly = true) private boolean filled; // set by onFilling
        @Attribute private LocalDateTime startsAt;
        @TabularSection(name = "items")
        private List<LifecycleOrderLine> items = new ArrayList<>();

        @Override public void onFilling() {
            this.filled = true;
        }

        @Override public void beforeWrite() {
            this.derivedStatusName = status == null ? null : status.name();
            this.summary = (getNumber() == null ? "" : getNumber()) + " / " + (title == null ? "" : title);
            for (LifecycleOrderLine item : items) {
                BigDecimal quantity = item.quantity == null ? BigDecimal.ZERO : item.quantity;
                BigDecimal price = item.price == null ? BigDecimal.ZERO : item.price;
                item.amount = quantity.multiply(price);
            }
        }

        @Override public void afterWrite() {
            AFTER_WRITES.incrementAndGet();
        }

        @Override public List<BusinessRule> rules() {
            // A cross-field rule that reads the enum: it only passes when the high-fidelity entity
            // really carries the resolved status, so it doubles as proof the materialization works.
            return List.of(new BusinessRule("status-with-title", "A titled order needs a status",
                    () -> title == null || title.isBlank() || status != null));
        }
    }

    @SuppressWarnings("unused") // Attribute values are populated through reflection.
    public static class LifecycleOrderLine extends TabularSectionRow {
        @Attribute private BigDecimal quantity;
        @Attribute private BigDecimal price = BigDecimal.ONE;
        @Attribute(readOnly = true) private BigDecimal amount;
        @Attribute private LocalDateTime happensAt;
    }

    @Catalog(name = "LifecycleWidgets", codePrefix = "LW-")
    @SuppressWarnings({"unused", "FieldMayBeFinal", "FieldCanBeLocal", "MismatchedQueryAndUpdateOfCollection"}) // Reflective model fixture.
    public static class LifecycleWidget extends CatalogObject
            implements BeforeWriteHandler, AfterWriteHandler, HasBusinessRules {
        static final AtomicInteger AFTER_WRITES = new AtomicInteger();
        @Attribute(length = 60) private String label;
        @Attribute(length = 60, required = true, readOnly = true) private String slug; // derived from label
        @Attribute private BigDecimal discount = BigDecimal.ZERO;
        @Attribute(readOnly = true) private float weight = 1.5f;
        @Attribute private LocalDateTime observedAt;
        @TabularSection(name = "lines") private List<CatalogLine> lines = new ArrayList<>();
        @Attribute private int lineCount;

        public BigDecimal getDiscount() { return discount; }

        @Override public void beforeWrite() {
            this.slug = label == null ? null : label.toLowerCase(Locale.ROOT);
            this.lineCount = lines.size();
        }

        @Override public void afterWrite() {
            AFTER_WRITES.incrementAndGet();
        }

        @Override public List<BusinessRule> rules() {
            // Field-scoped, so the dry-run validate can prove the message lands in fieldErrors.
            return List.of(BusinessRule.onField("label", "Label is required",
                    () -> label != null && !label.isBlank()));
        }
    }

    @SuppressWarnings("unused") // Attribute values are populated through reflection.
    public static class CatalogLine extends TabularSectionRow {
        private static boolean failConstruction;

        private CatalogLine() {
            if (failConstruction) throw new IllegalStateException("Cannot construct catalog line");
        }

        @Attribute(required = true, length = 20) private String property;
        @Attribute(secret = true, length = 8) private String secret;
        @Attribute private LocalDateTime happensAt;
        @Attribute private String photo;
    }

    private final MetadataRegistry registry = new MetadataRegistry();
    private Jdbi database;
    private AccessService access;
    private TestEntityStore.Stack stack;

    private final AccessSubject admin = AccessSubject.user("admin", java.util.Set.of("ADMIN", "MANAGER"));
    private final AccessSubject clerk = AccessSubject.user("clerk", java.util.Set.of("ADMIN"));
    private DocumentDescriptor orderDesc;
    private CatalogDescriptor widgetDesc;
    private EnumerationDescriptor statusEnum;
    private DocumentCommandService documentCommands;
    private CatalogCommandService catalogCommands;
    private GenericCatalogController catalogController;
    private DocumentQueryService documentQuery;
    private CatalogQueryService catalogQuery;
    private UiViewController views;

    @AfterEach
    void closeStore() {
        if (stack != null) stack.close();
    }

    @BeforeEach
    void setUp() {
        LifecycleOrder.AFTER_WRITES.set(0);
        LifecycleWidget.AFTER_WRITES.set(0);
        CatalogLine.failConstruction = false;
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        Jdbi jdbi = Jdbi.create(ds);
        database = jdbi;

        MetadataScanner scanner = new MetadataScanner(new DefaultNamingStrategy());
        statusEnum = scanner.scanEnumeration(LifecycleStatus.class);
        registry.registerEnumeration(statusEnum);
        orderDesc = scanner.scanDocument(LifecycleOrder.class);
        registry.registerDocument(orderDesc);
        widgetDesc = scanner.scan(LifecycleWidget.class);
        registry.registerCatalog(widgetDesc);

        new SchemaGenerator(registry).execute(jdbi);

        WebProperties props = new WebProperties();
        NumberGenerator numbers = new SequentialNumbers();
        SecretCipher cipher = new SecretCipher("test-key");
        access = new AccessService(registry, GRANTS);
        var fieldWrites = new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(LifecycleWidget.class, f -> {
                    f.field(LifecycleWidget::getDiscount).editableBy(TestRole.MANAGER);
                    f.field("lines.photo").editableBy(TestRole.MANAGER);
                }),
                FieldWritePolicy.of(LifecycleOrder.class, f -> f.field("items.price").editableBy(TestRole.MANAGER))
        ), GRANTS);
        var metadata = new ResolvedMetadataService(registry, new CheckRegistry(List.of()), fieldWrites);
        ApplicationEventPublisher events = event -> { };
        documentQuery = new DocumentQueryService(registry, jdbi);
        catalogQuery = new CatalogQueryService(registry, jdbi);
        // Posting is never reached by create/update, so a null PostingService is sufficient here.
        PostingService posting = null;
        stack = TestEntityStore.builder(ds, registry).numbers(numbers).cipher(cipher).events(events::publishEvent).build();
        documentCommands = new DocumentCommandService(registry, stack.jdbi(), props, posting,
                documentQuery, access, stack.store(), fieldWrites);
        catalogCommands = new CatalogCommandService(registry, stack.jdbi(), props, catalogQuery,
                access, stack.store(), fieldWrites);
        // duplicate() only needs the catalog services and messages.
        catalogController = new GenericCatalogController(catalogQuery, access, catalogCommands,
                new UiMessages(Map.of()), null);
        views = new UiViewController(registry, access, null, metadata, null, catalogQuery,
                documentQuery, null, null, props, new UiMessages(Map.of()), null, null);
    }

    @Test
    void catalogFieldsRejectChangedValuesOverHttpAndAllowUnchangedValuesAndTrustedWrites() throws Exception {
        var created = catalogCommands.create(widgetDesc,
                Map.of("label", "Widget", "slug", "ignored", "discount", 3), clerk);
        UUID id = UUID.fromString(created.get("_id").toString());
        assertThat(created.get("slug")).isEqualTo("widget");
        assertThat((BigDecimal) created.get("discount")).isEqualByComparingTo("0");

        var mvc = MockMvcBuilders.standaloneSetup(catalogController)
                .setCustomArgumentResolvers(AccessSubjectArgumentResolver.fixed(clerk))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
        var principal = UsernamePasswordAuthenticationToken.authenticated("clerk", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        var refusal = mvc.perform(put("/api/catalogs/LifecycleWidgets/{id}", id).principal(principal)
                        .contentType("application/json").content("""
                                {"label":"Blocked", "slug":"changed", "discount":3, "weight":2.25}
                                """))
                .andExpect(status().isBadRequest()).andReturn().getResponse();
        var errors = JSON.readTree(refusal.getContentAsByteArray()).path("fieldErrors");
        assertThat(errors.path("slug").get(0).asText()).contains("read-only");
        assertThat(errors.path("discount").get(0).asText()).contains("read-only");
        assertThat(errors.path("weight").get(0).asText()).contains("read-only");
        assertThat(catalogQuery.get(clerk, widgetDesc, id).get("label")).isEqualTo("Widget");

        var updated = catalogCommands.update(widgetDesc, id,
                Map.of("label", "Renamed", "slug", "widget", "discount", "0.000", "weight", 1.5), clerk);
        assertThat(updated.get("slug")).isEqualTo("renamed");
        var manager = catalogCommands.update(widgetDesc, id, Map.of("discount", 3), admin);
        assertThat((BigDecimal) manager.get("discount")).isEqualByComparingTo("3");

        var trusted = stack.store().find(LifecycleWidget.class, id);
        trusted.discount = BigDecimal.TEN;
        stack.store().save(trusted);
        assertThat((BigDecimal) catalogQuery.get(clerk, widgetDesc, id).get("discount")).isEqualByComparingTo("10");
    }

    @Test
    @SuppressWarnings("unchecked")
    void documentLocksUseStoredRowIdsAndKeepServerValuesWhenRowsMove() {
        var created = documentCommands.create(orderDesc, Map.of("filled", false, "items", List.of(
                Map.of("quantity", 2, "price", 7), Map.of("quantity", 3, "price", 9))), admin);
        UUID id = UUID.fromString(created.get("_id").toString());
        assertThat(created.get("filled")).isEqualTo(true);
        var lines = (List<Map<String, Object>>) created.get("items");
        Object first = lines.get(0).get("_id");
        Object second = lines.get(1).get("_id");
        var changed = Map.<String, Object>of("filled", false, "items", List.of(
                Map.of("id", second, "quantity", 3, "price", 7, "amount", 1)));

        assertThat(documentCommands.validate(orderDesc, id, changed, clerk).get("fieldErrors"))
                .asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP)
                .containsKeys("filled", "items[0].price", "items[0].amount");
        assertThatThrownBy(() -> documentCommands.update(orderDesc, id, changed, clerk))
                .isInstanceOfSatisfying(ValidationException.class, failure -> assertThat(failure.fieldErrors())
                        .containsKeys("filled", "items[0].price", "items[0].amount"));

        var updated = documentCommands.update(orderDesc, id, Map.of("filled", true, "items", List.of(
                Map.of("id", second, "quantity", 5, "price", "9.000", "amount", "27.000"),
                Map.of("id", first, "quantity", 2))), clerk);
        var reordered = (List<Map<String, Object>>) updated.get("items");
        assertThat(reordered).extracting(row -> row.get("_id")).containsExactly(second, first);
        assertThat((BigDecimal) reordered.getFirst().get("amount")).isEqualByComparingTo("45");
        assertThat((BigDecimal) reordered.getLast().get("price")).isEqualByComparingTo("7");

        var manager = documentCommands.update(orderDesc, id, Map.of("items", List.of(
                Map.of("id", second, "quantity", 5, "price", 12))), admin);
        var managerRows = (List<Map<String, Object>>) manager.get("items");
        assertThat((BigDecimal) managerRows.getFirst().get("amount")).isEqualByComparingTo("60");

        assertThatThrownBy(() -> documentCommands.update(orderDesc, id, Map.of("items", List.of(
                Map.of("id", first, "quantity", 5))), clerk))
                .isInstanceOfSatisfying(ValidationException.class, failure ->
                        assertThat(failure.fieldErrors()).containsKey("items[0].id"));

        var newRow = new HashMap<String, Object>();
        newRow.put("id", null);
        newRow.put("quantity", 4);
        newRow.put("price", 99);
        var expanded = documentCommands.update(orderDesc, id, Map.of("items", List.of(
                Map.of("id", second, "quantity", 5), newRow)), clerk);
        var expandedRows = (List<Map<String, Object>>) expanded.get("items");
        assertThat((BigDecimal) expandedRows.getFirst().get("price")).isEqualByComparingTo("12");
        assertThat((BigDecimal) expandedRows.getLast().get("price")).isEqualByComparingTo("1");
        assertThat((BigDecimal) expandedRows.getLast().get("amount")).isEqualByComparingTo("4");
    }

    @Test
    void malformedDocumentSectionsReturn400AndKeepStoredRows() throws Exception {
        var saved = documentCommands.create(orderDesc, Map.of("items", List.of(Map.of("quantity", 2))), clerk);
        UUID id = (UUID) saved.get("_id");
        var mvc = MockMvcBuilders.standaloneSetup(new GenericDocumentController(documentQuery, null, documentCommands, null))
                .setCustomArgumentResolvers(AccessSubjectArgumentResolver.fixed(clerk))
                .setControllerAdvice(new su.onno.error.http.OnnoExceptionHandler()).build();
        var principal = UsernamePasswordAuthenticationToken.authenticated("clerk", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));

        var malformed = Map.of("null", "items", "{}", "items", "[null]", "items[0]", "[1]", "items[0]",
                "[{\"id\":null,\"quantity\":1},null]", "items[1]");
        for (var input : malformed.entrySet()) {
            var response = mvc.perform(put("/api/documents/LifecycleOrders/{id}", id).principal(principal)
                            .contentType("application/json").content("{\"items\":" + input.getKey() + "}"))
                    .andExpect(status().isBadRequest()).andReturn().getResponse();
            assertThat(JSON.readTree(response.getContentAsByteArray()).path("fieldErrors").has(input.getValue()))
                    .isTrue();
            assertThat(documentQuery.get(clerk, orderDesc, id).get("items")).isEqualTo(saved.get("items"));
        }

        var report = documentCommands.validate(orderDesc, id,
                Map.of("items", java.util.Collections.singletonList(null)), clerk);
        assertThat(report).containsEntry("valid", false);
        assertThat(((Map<?, ?>) report.get("fieldErrors")).get("items[0]")).isEqualTo(List.of("Expected a row object"));
        mvc.perform(put("/api/documents/LifecycleOrders/{id}", id).principal(principal)
                        .contentType("application/json").content("{\"items\":[]}"))
                .andExpect(status().isOk());
        assertThat(documentQuery.get(clerk, orderDesc, id).get("items")).isEqualTo(List.of());
    }

    @Test
    void fieldDescriptorsResolveRoleRestrictionsForEveryFormField() throws Exception {
        var mvc = MockMvcBuilders.standaloneSetup(views).build();
        var staff = UsernamePasswordAuthenticationToken.authenticated("clerk", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        var manager = UsernamePasswordAuthenticationToken.authenticated("manager", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN"), new SimpleGrantedAuthority("ROLE_MANAGER")));

        var staffResponse = mvc.perform(get("/api/ui/view/catalogs/LifecycleWidgets/new").principal(staff)
                        .param("discount", "15")).andExpect(status().isOk()).andReturn().getResponse();
        var staffForm = JSON.readTree(staffResponse.getContentAsByteArray()).path("form");
        assertThat(field(staffForm.at("/meta/attributes"), "discount").path("readOnly").asBoolean()).isTrue();
        assertThat(staffForm.at("/initial/discount").asText()).isEqualTo("0");

        var managerResponse = mvc.perform(get("/api/ui/view/catalogs/LifecycleWidgets/new").principal(manager)
                        .param("discount", "15")).andExpect(status().isOk()).andReturn().getResponse();
        var managerForm = JSON.readTree(managerResponse.getContentAsByteArray()).path("form");
        assertThat(field(managerForm.at("/meta/attributes"), "discount").has("readOnly")).isFalse();
        assertThat(managerForm.at("/initial/discount").asText()).isEqualTo("15");

        var documentResponse = mvc.perform(get("/api/ui/view/documents/LifecycleOrders/new").principal(staff))
                .andExpect(status().isOk()).andReturn().getResponse();
        var columns = JSON.readTree(documentResponse.getContentAsByteArray())
                .at("/form/meta/tabularSections/0/attributes");
        assertThat(field(columns, "price").path("readOnly").asBoolean()).isTrue();
        assertThat(field(columns, "amount").path("readOnly").asBoolean()).isTrue();
    }

    @Test
    void duplicateDraftSkipsFullyLockedSectionsAndKeepsEditableRowsInOrder() throws Exception {
        var locks = new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(LifecycleWidget.class, fields -> {
                    fields.field("lines.property").editableBy(TestRole.MANAGER);
                    fields.field("lines.secret").readOnly();
                    fields.field("lines.happensAt").readOnly();
                    fields.field("lines.photo").readOnly();
                }),
                FieldWritePolicy.of(LifecycleOrder.class, fields -> {
                    fields.field("items.quantity").editableBy(TestRole.MANAGER);
                    fields.field("items.price").readOnly();
                    fields.field("items.happensAt").readOnly();
                })
        ), GRANTS);
        var metadata = new ResolvedMetadataService(registry, new CheckRegistry(List.of()), locks);
        var controller = new UiViewController(registry, new AccessService(registry, GRANTS), null, metadata,
                null, catalogQuery, documentQuery, null, null, new WebProperties(), new UiMessages(Map.of()), null, null);
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        var staff = UsernamePasswordAuthenticationToken.authenticated("clerk", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        var manager = UsernamePasswordAuthenticationToken.authenticated("manager", "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN"), new SimpleGrantedAuthority("ROLE_MANAGER")));
        var widget = catalogCommands.create(widgetDesc, Map.of("label", "Widget", "lines",
                List.of(Map.of("property", "A"), Map.of("property", "B"))), admin);
        var order = documentCommands.create(orderDesc, Map.of("items", List.of(Map.of("quantity", 2, "price", 7))), admin);
        String catalog = "/api/ui/view/catalogs/LifecycleWidgets/" + widget.get("_id") + "/duplicate";
        String document = "/api/ui/view/documents/LifecycleOrders/" + order.get("_id") + "/duplicate";

        assertThat(duplicateDraft(mvc, catalog, staff).path("lines")).isEqualTo(JSON.createArrayNode());
        assertThat(duplicateDraft(mvc, document, staff).path("items")).isEqualTo(JSON.createArrayNode());
        var lines = duplicateDraft(mvc, catalog, manager).path("lines");
        assertThat(lines.findValuesAsText("property")).containsExactly("A", "B");
        var items = duplicateDraft(mvc, document, manager).path("items");
        assertThat(items.at("/0/quantity").asInt()).isEqualTo(2);
        assertThat(items.get(0).has("price")).isFalse();
        assertThat(items.get(0).has("amount")).isFalse();
    }

    private static JsonNode duplicateDraft(MockMvc mvc, String url, Principal principal) throws Exception {
        var response = mvc.perform(get(url).principal(principal)).andExpect(status().isOk()).andReturn().getResponse();
        return JSON.readTree(response.getContentAsByteArray()).at("/form/initial");
    }

    @Test
    @SuppressWarnings("unchecked")
    void restDuplicateSkipsFullyLockedSectionsAndKeepsEditableColumns() {
        var locks = new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(LifecycleWidget.class, fields -> {
                    fields.field("lines.property").editableBy(TestRole.MANAGER);
                    fields.field("lines.secret").readOnly();
                    fields.field("lines.happensAt").readOnly();
                    fields.field("lines.photo").readOnly();
                }),
                FieldWritePolicy.of(LifecycleOrder.class, fields -> {
                    fields.field("items.quantity").editableBy(TestRole.MANAGER);
                    fields.field("items.price").readOnly();
                    fields.field("items.happensAt").readOnly();
                })
        ), GRANTS);
        var localAccess = new AccessService(registry, GRANTS);
        var catCmd = new CatalogCommandService(registry, stack.jdbi(), new WebProperties(), catalogQuery,
                localAccess, stack.store(), locks);
        var docCmd = new DocumentCommandService(registry, stack.jdbi(), new WebProperties(), null, documentQuery,
                localAccess, stack.store(), locks);
        var catCtrl = new GenericCatalogController(catalogQuery, localAccess, catCmd, new UiMessages(Map.of()), null);
        var docCtrl = new GenericDocumentController(documentQuery, localAccess, docCmd, null);

        var managerSubject = AccessSubject.user("manager", java.util.Set.of("ADMIN", "MANAGER"));
        var widget = catalogCommands.create(widgetDesc, Map.of("label", "Widget", "lines", List.of(
                Map.of("property", "A", "happensAt", "2026-10-28T12:00", "photo", "https://example.test/a.png"),
                Map.of("property", "B"))), admin);
        var order = documentCommands.create(orderDesc, Map.of("items", List.of(
                Map.of("quantity", 2, "price", 7, "happensAt", "2026-10-28T12:00"))), admin);
        UUID widgetId = (UUID) widget.get("_id");
        UUID orderId = (UUID) order.get("_id");

        var staffWidget = catCtrl.duplicate(widgetDesc.logicalName(), widgetId, "logical", clerk);
        assertThat((List<?>) staffWidget.get("lines")).isEmpty();
        assertThat(staffWidget.get("lineCount")).isEqualTo(0);

        var staffOrder = docCtrl.duplicate(orderDesc.logicalName(), orderId, "logical", clerk);
        assertThat((List<?>) staffOrder.get("items")).isEmpty();

        var managerWidget = catCtrl.duplicate(widgetDesc.logicalName(), widgetId, "logical", managerSubject);
        var managerLines = (List<Map<String, Object>>) managerWidget.get("lines");
        assertThat(managerLines).extracting(r -> r.get("property")).containsExactly("A", "B");
        assertThat(managerLines.getFirst().get("happensAt")).isNull();
        assertThat(managerLines.getFirst().get("photo")).isNull();

        var managerOrder = docCtrl.duplicate(orderDesc.logicalName(), orderId, "logical", managerSubject);
        var managerItems = (List<Map<String, Object>>) managerOrder.get("items");
        assertThat(managerItems).hasSize(1);
        assertThat((BigDecimal) managerItems.getFirst().get("quantity")).isEqualByComparingTo("2");
        assertThat((BigDecimal) managerItems.getFirst().get("price")).isEqualByComparingTo("1");
        assertThat((BigDecimal) managerItems.getFirst().get("amount")).isEqualByComparingTo("2");
        assertThat(managerItems.getFirst().get("happensAt")).isNull();
    }

    @Catalog(name = "RestrictedRefOwners")
    @SuppressWarnings("unused")
    public static class RestrictedRefOwner extends CatalogObject {
        @Attribute private String codeTag;
    }

    @Catalog(name = "RestrictedRefItems")
    @SuppressWarnings("unused")
    public static class RestrictedRefItem extends CatalogObject {
        @Attribute private String title;
        @Attribute private Ref<RestrictedRefOwner> owner;

        public Ref<RestrictedRefOwner> getOwner() { return owner; }
    }

    @Test
    void restrictedLockedRefEchoedAsNullIsPreservedOnUpdate() {
        var ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        var jdbi = Jdbi.create(ds);
        var scanner = new MetadataScanner(new DefaultNamingStrategy());
        var localRegistry = new MetadataRegistry();
        var ownerDesc = scanner.scan(RestrictedRefOwner.class);
        var itemDesc = scanner.scan(RestrictedRefItem.class);
        localRegistry.registerCatalog(ownerDesc);
        localRegistry.registerCatalog(itemDesc);
        new SchemaGenerator(localRegistry).execute(jdbi);

        var grants = RoleGrants.of(TestRole.class)
                .role(TestRole.ADMIN, r -> r.read(RestrictedRefOwner.class).write(RestrictedRefItem.class))
                .role(TestRole.MANAGER, r -> r.write(RestrictedRefOwner.class, RestrictedRefItem.class));
        var policies = new RecordPolicies(localRegistry, List.of(
                RecordAccessPolicy.forCatalog(RestrictedRefOwner.class)
                        .appliesTo("ADMIN")
                        .read(RecordScope.eq("codeTag", Subject.username()))
        ), grants);
        var compiler = new su.onno.service.RecordScopeCompiler(policies);
        var access = new AccessService(localRegistry, grants);
        var fieldWrites = new FieldWriteAccess(localRegistry, List.of(
                FieldWritePolicy.of(RestrictedRefItem.class, f -> f.field(RestrictedRefItem::getOwner).editableBy(TestRole.MANAGER))
        ), grants);
        try (var localStack = TestEntityStore.builder(ds, localRegistry)
                .numbers(new SequentialNumbers()).cipher(new SecretCipher(null)).events(e -> {}).build()) {
            var q = new CatalogQueryService(localRegistry, localStack.jdbi(), compiler, access);
            var c = new CatalogCommandService(localRegistry, localStack.jdbi(), new WebProperties(),
                    q, access, localStack.store(), fieldWrites);

            var manager = AccessSubject.user("manager", java.util.Set.of("MANAGER"));
            var hiddenOwner = UUID.fromString(c.create(ownerDesc, Map.of("codeTag", "someone-else"), manager)
                    .get("_id").toString());
            var itemId = UUID.fromString(c.create(itemDesc, Map.of("title", "Before", "owner", hiddenOwner.toString()), manager)
                    .get("_id").toString());

            // Read as clerk echoes owner = null because hiddenOwner is outside clerk's read scope.
            var readAsClerk = EntityJsonRepresentation.catalog(itemDesc, q.get(clerk, itemDesc, itemId), EntityJsonRepresentation.Mode.LOGICAL);
            assertThat(readAsClerk.get("owner")).isNull();

            // Echoing null back on update must preserve hiddenOwner rather than throwing 400 "owner is read-only".
            var body = new HashMap<String, Object>();
            body.put("title", "After");
            body.put("owner", null);
            c.update(itemDesc, itemId, body, clerk);
            assertThat(localStack.store().find(RestrictedRefItem.class, itemId).owner.id()).isEqualTo(hiddenOwner);
            assertThat(q.get(admin, itemDesc, itemId).get("title")).isEqualTo("After");

            // Submitting an actual different UUID for the locked field still fails as read-only.
            assertThatThrownBy(() -> c.update(itemDesc, itemId,
                    Map.of("title", "Hack", "owner", UUID.randomUUID().toString()), clerk))
                    .isInstanceOfSatisfying(ValidationException.class, failure ->
                            assertThat(failure.fieldErrors()).containsKey("owner"));
        }
    }

    private static JsonNode field(JsonNode attributes, String name) {
        for (JsonNode attribute : attributes) {
            if (attribute.path("fieldName").asText().equals(name)) return attribute;
        }
        throw new AssertionError("Missing field " + name);
    }

    @Test
    void matchedCatalogLineKeepsSecretEvenWhenTheMaskExceedsItsLengthLimit() {
        UUID id = (UUID) catalogCommands.create(widgetDesc, Map.of("label", "Profile",
                "lines", List.of(Map.of("property", "one", "secret", "stored"))), admin).get("_id");
        UUID rowId = stack.store().find(LifecycleWidget.class, id).lines.getFirst().getId();
        var update = Map.<String, Object>of("lines", List.of(
                Map.of("id", rowId, "property", "two", "secret", SecretRedactor.SET)));
        assertThat(catalogCommands.validate(widgetDesc, id, update, clerk)).containsEntry("valid", true);
        catalogCommands.update(widgetDesc, id, update, clerk);
        var row = stack.store().find(LifecycleWidget.class, id).lines.getFirst();
        assertThat(row.property).isEqualTo("two");
        assertThat(row.secret).isEqualTo("stored");
        assertThatThrownBy(() -> catalogCommands.update(widgetDesc, id, Map.of("lines", List.of(
                Map.of("id", rowId, "property", "three", "secret", "too-long-value"))), clerk))
                .isInstanceOfSatisfying(ValidationException.class,
                        e -> assertThat(e.fieldErrors()).containsKey("lines[0].secret"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogLines_saveReplaceClearAndKeepOnPartialUpdate() {
        var created = catalogCommands.create(widgetDesc, Map.of("label", "Profile", "lines",
                List.of(Map.of("property", "event", "happens_at", "2026-10-26T12:00:00"), Map.of("property", "duration"))), admin);
        UUID id = UUID.fromString(created.get("_id").toString());
        assertThat(created.get("line_count")).isEqualTo(2);
        var lines = (List<Map<String, Object>>) created.get("lines");
        assertThat(lines).extracting(r -> r.get("property")).containsExactly("event", "duration");
        assertThat(lines).extracting(r -> r.get("_line_number")).containsExactly(1, 2);
        var logical = EntityJsonRepresentation.catalog(widgetDesc, created, EntityJsonRepresentation.Mode.LOGICAL);
        assertThat(((List<Map<String, Object>>) logical.get("lines")).getFirst())
                .containsKeys("id", "parentId", "lineNumber", "property")
                .containsEntry("happensAt", "2026-10-26T12:00");

        var partial = catalogCommands.update(widgetDesc, id, Map.of("label", "Renamed"), admin);
        assertThat(partial.get("line_count")).isEqualTo(2);
        assertThat((List<?>) partial.get("lines")).hasSize(2);
        var replaced = catalogCommands.update(widgetDesc, id,
                Map.of("lines", List.of(Map.of("property", "changed"))), admin);
        assertThat(replaced.get("line_count")).isEqualTo(1);
        assertThat((List<?>) replaced.get("lines")).hasSize(1);
        var cleared = catalogCommands.update(widgetDesc, id, Map.of("lines", List.of()), admin);
        assertThat((List<?>) cleared.get("lines")).isEmpty();
        assertThat(cleared.get("line_count")).isEqualTo(0);
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogDuplicate_leavesTheSourcesUploadedFilesBehind() {
        var source = catalogCommands.create(widgetDesc, Map.of("label", "Profile", "lines", List.of(
                Map.of("property", "event", "photo", "/api/media/2026/event.png"),
                Map.of("property", "duration", "photo", "https://example.test/elsewhere.png"))), admin);
        catalogController.setMediaProperties(new org.springframework.beans.factory.support.StaticListableBeanFactory(
                Map.of("media", new su.onno.web.media.MediaProperties()))
                .getBeanProvider(su.onno.web.media.MediaProperties.class));

        var copy = catalogController.duplicate(widgetDesc.logicalName(), (UUID) source.get("_id"), "logical", admin);

        // The file is bound to the source record, so the copy must not refer to it.
        var copiedLines = (List<Map<String, Object>>) copy.get("lines");
        assertThat(copiedLines).hasSize(2);
        assertThat(copiedLines.getFirst()).containsEntry("property", "event");
        assertThat(copiedLines.getFirst().get("photo")).isNull();
        assertThat(copiedLines.get(1)).containsEntry("photo", "https://example.test/elsewhere.png");
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogDuplicate_copiesOrderedLinesWithFreshIdsAndWithoutSecrets() {
        var source = catalogCommands.create(widgetDesc, Map.of("label", "Profile", "lines", List.of(
                Map.of("property", "event", "happensAt", "2026-10-28T12:00"),
                Map.of("property", "duration"))), admin);
        UUID sourceId = (UUID) source.get("_id");
        var sourceLines = (List<Map<String, Object>>) source.get("lines");
        String table = widgetDesc.tabularSections().getFirst().tableName();
        database.useHandle(h -> h.createUpdate("UPDATE " + table + " SET secret = :secret WHERE _parent_id = :id")
                .bind("secret", "source secret").bind("id", sourceId).execute());

        var copy = catalogController.duplicate(widgetDesc.logicalName(), sourceId, "logical", admin);
        UUID copyId = UUID.fromString(copy.get("id").toString());
        var copiedLines = (List<Map<String, Object>>) copy.get("lines");
        assertThat(copyId).isNotEqualTo(sourceId);
        assertThat(copy.get("code")).isNotEqualTo(source.get("_code"));
        assertThat(copy.get("label")).isEqualTo("Profile");
        assertThat(copiedLines).extracting(row -> row.get("property")).containsExactly("event", "duration");
        assertThat(copiedLines).extracting(row -> row.get("lineNumber")).containsExactly(1, 2);
        assertThat(copiedLines.getFirst()).containsEntry("happensAt", "2026-10-28T12:00");
        for (int i = 0; i < copiedLines.size(); i++) {
            assertThat(copiedLines.get(i).get("id")).isNotEqualTo(sourceLines.get(i).get("_id"));
            assertThat(copiedLines.get(i).get("parentId")).isEqualTo(copyId);
        }
        assertThat(database.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM " + table
                        + " WHERE _parent_id = :id AND secret IS NOT NULL")
                .bind("id", copyId).mapTo(Integer.class).one()).intValue()).isZero();

        catalogCommands.update(widgetDesc, copyId, Map.of("lines", List.of()), admin);
        assertThat((List<?>) catalogQuery.get(admin, widgetDesc, sourceId).get("lines")).hasSize(2);
    }

    @Test
    void catalogLines_constructorFailureRejectsSaveInsteadOfDroppingRows() {
        CatalogLine.failConstruction = true;
        assertThatThrownBy(() -> catalogCommands.create(widgetDesc,
                Map.of("label", "Profile", "lines", List.of(Map.of("property", "event"))), admin))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("lines");
        assertThat(database.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM " + widgetDesc.tableName())
                .mapTo(Integer.class).one()).intValue()).isZero();
        assertThat(LifecycleWidget.AFTER_WRITES.get()).isZero();
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogLines_validateWithoutSavingAndRejectMalformedInput() {
        var report = catalogCommands.validate(widgetDesc, null,
                Map.of("label", "Profile", "lines", List.of(Map.of())), admin);
        assertThat(report.get("valid")).isEqualTo(false);
        assertThat((Map<String, ?>) report.get("fieldErrors")).containsKey("lines[0].property");
        assertThat(LifecycleWidget.AFTER_WRITES.get()).isZero();
        for (Object invalid : List.of("not a list", List.of("not a row"), List.of(Map.of()))) {
            assertThatThrownBy(() -> catalogCommands.create(widgetDesc,
                    Map.of("label", "Profile", "lines", invalid), admin))
                    .isInstanceOf(ValidationException.class);
        }
        assertThat(database.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM " + widgetDesc.tableName())
                .mapTo(Integer.class).one()).intValue()).isZero();
    }

    @Test
    void catalogLines_staleVersionCannotReplaceRows() {
        var created = catalogCommands.create(widgetDesc, Map.of("label", "Original", "lines",
                List.of(Map.of("property", "kept"))), admin);
        UUID id = UUID.fromString(created.get("_id").toString());
        catalogCommands.update(widgetDesc, id, Map.of("label", "Updated"), admin);
        assertThatThrownBy(() -> catalogCommands.update(widgetDesc, id,
                Map.of("version", created.get("_version"), "lines", List.of()), admin))
                .isInstanceOf(su.onno.repository.OptimisticLockException.class);
        assertThat((List<?>) catalogQuery.get(admin, widgetDesc, id).get("lines")).hasSize(1);
    }

    @Test
    void deleteTranslatesOptimisticLockingFailureToOptimisticLockException() {
        var createdCatalog = catalogCommands.create(widgetDesc, Map.of("label", "ToDelete"), admin);
        UUID catalogId = UUID.fromString(createdCatalog.get("_id").toString());
        var createdDoc = documentCommands.create(orderDesc, Map.of("title", "ToDelete", "status", "NEW"), admin);
        UUID docId = UUID.fromString(createdDoc.get("_id").toString());

        su.onno.service.EntityStore failingStore = new su.onno.service.EntityStore(null, null) {
            @Override public <T> T find(Class<T> type, UUID id) { return stack.store().find(type, id); }
            @Override public void delete(Object aggregate) {
                throw new org.springframework.dao.OptimisticLockingFailureException("stale row");
            }
        };
        var failingCatalogs = new CatalogCommandService(registry, database, new WebProperties(), catalogQuery, access, failingStore);
        var failingDocs = new DocumentCommandService(registry, database, new WebProperties(), null, documentQuery, access, failingStore);

        assertThatThrownBy(() -> failingCatalogs.delete(widgetDesc, catalogId, admin))
                .isInstanceOf(su.onno.repository.OptimisticLockException.class);
        assertThatThrownBy(() -> failingDocs.delete(orderDesc, docId, admin))
                .isInstanceOf(su.onno.repository.OptimisticLockException.class);
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogLines_databaseFailureRollsBackHeaderAndAllLines() {
        var created = catalogCommands.create(widgetDesc, Map.of("label", "Original", "lines",
                List.of(Map.of("property", "kept"))), admin);
        UUID id = UUID.fromString(created.get("_id").toString());
        database.useHandle(h -> h.execute("ALTER TABLE " + widgetDesc.tabularSections().getFirst().tableName()
                + " ADD CONSTRAINT reject_bad CHECK (property <> 'bad')"));
        int hooksBefore = LifecycleWidget.AFTER_WRITES.get();
        assertThatThrownBy(() -> catalogCommands.update(widgetDesc, id,
                Map.of("label", "Changed", "lines", List.of(Map.of("property", "ok"), Map.of("property", "bad"))), admin))
                .isInstanceOf(RuntimeException.class);
        var unchanged = catalogQuery.get(admin, widgetDesc, id);
        assertThat(unchanged.get("label")).isEqualTo("Original");
        assertThat(unchanged.get("_version")).isEqualTo(created.get("_version"));
        assertThat((List<Map<String, Object>>) unchanged.get("lines"))
                .extracting(r -> r.get("property")).containsExactly("kept");
        assertThat(LifecycleWidget.AFTER_WRITES.get()).isEqualTo(hooksBefore);
        assertThatThrownBy(() -> catalogCommands.create(widgetDesc,
                Map.of("label", "Failed", "lines", List.of(Map.of("property", "bad"))), admin))
                .isInstanceOf(RuntimeException.class);
        assertThat(database.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM " + widgetDesc.tableName())
                .mapTo(Integer.class).one()).intValue()).isEqualTo(1);
    }

    @Test
    void documentCreate_runsOnFillingAndBeforeWrite_persistingDerivedFields() {
        Map<String, Object> body = new HashMap<>();
        body.put("title", "Spring order");
        body.put("status", statusId("IN_PROGRESS").toString());

        Map<String, Object> created = documentCommands.create(orderDesc, body, admin);
        UUID id = (UUID) created.get("_id");

        Map<String, Object> row = documentQuery.get(AccessSubject.system(), orderDesc, id);
        String number = (String) row.get("_number");
        assertThat(row.get(column(orderDesc.attributes(), "derivedStatusName"))).isEqualTo("IN_PROGRESS");
        assertThat(row.get(column(orderDesc.attributes(), "summary"))).isEqualTo(number + " / Spring order");
        assertThat(row.get(column(orderDesc.attributes(), "filled"))).isEqualTo(Boolean.TRUE);
        assertThat(row.get("status_name")).isEqualTo("IN_PROGRESS");
        assertThat(EntityJsonRepresentation.document(orderDesc, row, EntityJsonRepresentation.Mode.LOGICAL))
                .containsEntry("statusName", "IN_PROGRESS");
    }

    @Test
    void documentUpdate_recomputesDerivedFieldFromChangedEnum() {
        Map<String, Object> create = new HashMap<>();
        create.put("title", "Order X");
        create.put("status", statusId("NEW").toString());
        UUID id = (UUID) documentCommands.create(orderDesc, create, admin).get("_id");

        Map<String, Object> update = new HashMap<>();
        update.put("status", statusId("DONE").toString());
        documentCommands.update(orderDesc, id, update, admin);

        Map<String, Object> row = documentQuery.get(AccessSubject.system(), orderDesc, id);
        assertThat(row.get(column(orderDesc.attributes(), "derivedStatusName"))).isEqualTo("DONE");
    }

    @Test
    @SuppressWarnings("unchecked")
    void documentCreateAndUpdate_persistDerivedTabularRowFields() {
        Map<String, Object> create = new HashMap<>();
        create.put("status", statusId("NEW").toString());
        create.put("items", List.of(Map.of("quantity", 2, "price", 7.5)));

        Map<String, Object> created = documentCommands.create(orderDesc, create, admin);
        UUID id = (UUID) created.get("_id");
        List<Map<String, Object>> createdItems = (List<Map<String, Object>>) created.get("items");
        assertThat(createdItems).singleElement().satisfies(row ->
                assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("15.00"));

        documentCommands.update(orderDesc, id,
                Map.of("items", List.of(Map.of("id", createdItems.getFirst().get("_id"),
                        "quantity", 3, "price", 4))), admin);

        List<Map<String, Object>> updatedItems = (List<Map<String, Object>>)
                documentQuery.get(AccessSubject.system(), orderDesc, id).get("items");
        assertThat(updatedItems).singleElement().satisfies(row ->
                assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("12.00"));
    }

    @Test
    void documentCreate_failingBusinessRule_rejectsTheWrite() {
        Map<String, Object> body = new HashMap<>();
        body.put("title", "Titled but statusless");

        assertThatThrownBy(() -> documentCommands.create(orderDesc, body, admin))
                .isInstanceOf(ValidationException.class)
                .hasMessageContaining("needs a status");
    }

    @Test
    void catalogCreate_runsBeforeWrite_persistingDerivedField() {
        Map<String, Object> body = new HashMap<>();
        body.put("description", "Big Widget");
        body.put("label", "Big Widget");

        UUID id = (UUID) catalogCommands.create(widgetDesc, body, admin).get("_id");

        Map<String, Object> row = catalogQuery.get(AccessSubject.system(), widgetDesc, id);
        assertThat(row.get(column(widgetDesc.attributes(), "slug"))).isEqualTo("big widget");
    }

    @Test
    void catalogUpdate_recomputesDerivedField() {
        Map<String, Object> create = new HashMap<>();
        create.put("label", "Alpha");
        UUID id = (UUID) catalogCommands.create(widgetDesc, create, admin).get("_id");

        Map<String, Object> update = new HashMap<>();
        update.put("label", "Beta");
        catalogCommands.update(widgetDesc, id, update, admin);

        Map<String, Object> row = catalogQuery.get(AccessSubject.system(), widgetDesc, id);
        assertThat(row.get(column(widgetDesc.attributes(), "slug"))).isEqualTo("beta");
    }

    @Test
    void genericCommandsRunAfterWriteOnlyAfterSuccessfulPersistence() {
        UUID documentId = (UUID) documentCommands.create(orderDesc,
                Map.of("status", statusId("NEW").toString()), admin).get("_id");
        documentCommands.update(orderDesc, documentId,
                Map.of("status", statusId("DONE").toString()), admin);
        documentCommands.validate(orderDesc, documentId,
                Map.of("status", statusId("NEW").toString()), admin);

        UUID catalogId = (UUID) catalogCommands.create(widgetDesc,
                Map.of("label", "Alpha"), admin).get("_id");
        catalogCommands.update(widgetDesc, catalogId, Map.of("label", "Beta"), admin);
        catalogCommands.validate(widgetDesc, catalogId, Map.of("label", "Gamma"), admin);

        assertThat(LifecycleOrder.AFTER_WRITES).hasValue(2);
        assertThat(LifecycleWidget.AFTER_WRITES).hasValue(2);
    }

    @Test
    @SuppressWarnings("unchecked")
    void documentValidate_reportsCrossFieldRuleFailure_withoutPersisting() {
        Map<String, Object> body = new HashMap<>();
        body.put("title", "Titled but statusless");

        Map<String, Object> report = documentCommands.validate(orderDesc, null, body, admin);

        assertThat(report.get("valid")).isEqualTo(false);
        assertThat((List<String>) report.get("formErrors"))
                .anyMatch(m -> m.contains("needs a status"));
        assertThat(documentQuery.count(AccessSubject.system(), orderDesc)).isZero();
    }

    @Test
    @SuppressWarnings("unchecked")
    void documentValidate_passesWhenRulesHold() {
        Map<String, Object> body = new HashMap<>();
        body.put("title", "Complete order");
        body.put("status", statusId("NEW").toString());

        Map<String, Object> report = documentCommands.validate(orderDesc, null, body, admin);

        assertThat(report.get("valid")).isEqualTo(true);
        assertThat((Map<String, List<String>>) report.get("fieldErrors")).isEmpty();
        assertThat((List<String>) report.get("formErrors")).isEmpty();
    }

    @Test
    @SuppressWarnings("unchecked")
    void documentValidate_updateMode_overlaysChangesOnStoredRecord() {
        Map<String, Object> create = new HashMap<>();
        create.put("title", "Order Y");
        create.put("status", statusId("NEW").toString());
        UUID id = (UUID) documentCommands.create(orderDesc, create, admin).get("_id");

        // Clearing the status on a titled order breaks the cross-field rule — the dry run must
        // see the merged state (stored title + submitted null status), not just the delta.
        Map<String, Object> change = new HashMap<>();
        change.put("status", null);
        Map<String, Object> report = documentCommands.validate(orderDesc, id, change, admin);

        assertThat(report.get("valid")).isEqualTo(false);
        assertThat((List<String>) report.get("formErrors"))
                .anyMatch(m -> m.contains("needs a status"));
        // Dry run only — the stored document still carries its status.
        Map<String, Object> row = documentQuery.get(AccessSubject.system(), orderDesc, id);
        assertThat(row.get(column(orderDesc.attributes(), "derivedStatusName"))).isEqualTo("NEW");
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogValidate_fieldScopedRule_landsInFieldErrors() {
        Map<String, Object> body = new HashMap<>();
        body.put("description", "Unlabeled");

        Map<String, Object> report = catalogCommands.validate(widgetDesc, null, body, admin);

        assertThat(report.get("valid")).isEqualTo(false);
        Map<String, List<String>> fieldErrors = (Map<String, List<String>>) report.get("fieldErrors");
        assertThat(fieldErrors).containsKey("label");
        assertThat(fieldErrors.get("label")).anyMatch(m -> m.contains("Label is required"));
    }

    @Test
    void genericWritesRejectOffsetBearingLocalDateTimesWithFieldErrors() {
        assertInvalidLocalDateTime(
                () -> catalogCommands.create(widgetDesc,
                        Map.of("label", "Clock", "observedAt", "2026-06-04T10:00+03:00"), admin),
                "observedAt");

        assertInvalidLocalDateTime(
                () -> documentCommands.create(orderDesc,
                        Map.of("startsAt", "2026-06-04T10:00Z"), admin),
                "startsAt");

        assertInvalidLocalDateTime(
                () -> documentCommands.create(orderDesc,
                        Map.of("date", "2026-06-04T10:00+03:00"), admin),
                "date");

        assertInvalidLocalDateTime(
                () -> documentCommands.create(orderDesc,
                        Map.of("items", List.of(Map.of(
                                "happensAt", "2026-06-04T10:00+03:00"))), admin),
                "items[0].happensAt");
    }

    @Test
    @SuppressWarnings("unchecked")
    void dryRunValidationRejectsOffsetBearingLocalDateTimes() {
        Map<String, Object> report = documentCommands.validate(orderDesc, null,
                Map.of("startsAt", "2026-06-04T10:00+03:00"), admin);

        assertThat(report.get("valid")).isEqualTo(false);
        Map<String, List<String>> fieldErrors =
                (Map<String, List<String>>) report.get("fieldErrors");
        assertThat(fieldErrors).containsKey("startsAt");
        assertThat(fieldErrors.get("startsAt")).allMatch(message -> message.contains("offset-free ISO"));
    }

    private static void assertInvalidLocalDateTime(Runnable write, String field) {
        assertThatThrownBy(write::run)
                .isInstanceOfSatisfying(ValidationException.class, error -> {
                    assertThat(error.fieldErrors()).containsKey(field);
                    assertThat(error.fieldErrors().get(field))
                            .allMatch(message -> message.contains("offset-free ISO"));
                });
    }

    private UUID statusId(String name) {
        return statusEnum.values().stream()
                .filter(v -> v.name().equals(name))
                .map(su.onno.metadata.EnumerationValueDescriptor::id)
                .findFirst()
                .orElseThrow();
    }

    private static String column(List<AttributeDescriptor> attributes, String fieldName) {
        return attributes.stream()
                .filter(a -> a.fieldName().equals(fieldName))
                .map(AttributeDescriptor::columnName)
                .findFirst()
                .orElseThrow();
    }

    /** Deterministic numbering so tests don't need the JDBC sequence table. */
    static final class SequentialNumbers implements NumberGenerator {
        private final AtomicInteger counter = new AtomicInteger();

        @Override public String nextNumber(String entityName, int length) {
            return pad(counter.incrementAndGet(), length);
        }

        @Override public String nextCode(String entityName, int length) {
            return pad(counter.incrementAndGet(), length);
        }

        private static String pad(int value, int length) {
            return String.format("%0" + Math.max(1, length) + "d", value);
        }
    }

}
