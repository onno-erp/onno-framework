package su.onno.web;

import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.spring5.SpringConnectionFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import su.onno.access.AccessSubject;
import su.onno.error.http.OnnoExceptionHandler;
import su.onno.error.http.OnnoFrameworkExceptionHandler;
import su.onno.service.CatalogQueryService;
import su.onno.service.RegisterQueryService;
import su.onno.service.InformationRegisterQueryService;
import su.onno.service.AccessService;
import su.onno.service.EntityListExport;
import su.onno.service.RecordScopeCompiler;
import su.onno.service.EntityAccessPolicy;
import su.onno.service.WebProperties;
import su.onno.service.ServiceException;
import su.onno.access.RecordAccessPolicy;
import su.onno.access.RecordPolicies;
import su.onno.access.RecordScope;
import su.onno.access.RoleGrants;
import su.onno.access.RoleKey;
import su.onno.annotations.AccumulationRegister;
import su.onno.annotations.Attribute;
import su.onno.annotations.Catalog;
import su.onno.annotations.Dimension;
import su.onno.annotations.Resource;
import su.onno.annotations.InformationRegister;
import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.AccumulationRecord;
import su.onno.model.AccumulationType;
import su.onno.model.CatalogObject;
import su.onno.model.InformationRecord;
import su.onno.model.Periodicity;
import su.onno.schema.SchemaGenerator;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class EntityListExportTest {
    DataSource dataSource;

    @Catalog(name = "Export clients")
    static class Client extends CatalogObject {
        @Attribute private String region;
        @Attribute private String tier;
        @Attribute private LocalDate openedOn;
        @Attribute(precision = 12, scale = 2) private BigDecimal amount;
        @Attribute(secret = true) private String token;
    }

    @AccumulationRegister(name = "Export stock", type = AccumulationType.BALANCE)
    static class Stock extends AccumulationRecord {
        @Dimension private String site;
        @Resource private BigDecimal amount;
    }

    @InformationRegister(name = "ExportPrices", periodicity = Periodicity.SECOND)
    static class Price extends InformationRecord {
        @Dimension private String site;
        @Dimension private String region;
        @Resource private BigDecimal amount;
        @Attribute(secret = true) private String token;
    }

    @InformationRegister(name = "ExportCurrent")
    static class CurrentPrice extends InformationRecord {
        @Dimension private String site;
        @Resource private BigDecimal amount;
    }

    private enum TestRole implements RoleKey { READER, ADMIN, GUEST }

    private static final RoleGrants GRANTS = RoleGrants.of(TestRole.class)
            .role(TestRole.READER, role -> role.read(Client.class, Price.class, CurrentPrice.class))
            .role(TestRole.ADMIN, role -> role.read(Client.class, Stock.class));
    private static final List<String> NONE = List.of();
    private static final AccessSubject.User READER = AccessSubject.user("reader", Set.of(TestRole.READER.name()));
    private static final AccessSubject.User ADMIN = AccessSubject.user("admin", Set.of(TestRole.ADMIN.name()));
    private static final EntityListExport.Query TERMS = new EntityListExport.Query(
            "_code", true, "match", null, null, List.of("tier,gold"), NONE, NONE, NONE, NONE, NONE, null);
    private static final List<EntityListExport.Column> COLUMNS = List.of(
            new EntityListExport.Column("opened_on", "Opened"),
            new EntityListExport.Column("_code", "Code"),
            new EntityListExport.Column("amount", "Amount"));
    private static final LocalDate OPENED = LocalDate.of(2026, 11, 16);

    private CatalogDescriptor client;
    private AccumulationRegisterDescriptor stock;
    private Jdbi jdbi;
    private AccessService access;
    private CatalogQueryService query;
    private MetadataRegistry registry;
    private RecordScopeCompiler scopes;

    @BeforeEach
    void setUp() {
        jdbi = createJdbi();
        registry = new MetadataRegistry();
        var scanner = new MetadataScanner(new DefaultNamingStrategy());
        client = scanner.scan(Client.class);
        stock = scanner.scanRegister(Stock.class);
        registry.registerCatalog(client);
        registry.registerAccumulation(stock);
        registry.registerInformationRegister(scanner.scanInformationRegister(Price.class));
        registry.registerInformationRegister(scanner.scanInformationRegister(CurrentPrice.class));
        new SchemaGenerator(registry).execute(jdbi);
        scopes = new RecordScopeCompiler(new RecordPolicies(registry, List.of(
                RecordAccessPolicy.forCatalog(Client.class).appliesTo(TestRole.READER.name())
                        .read(RecordScope.eq("region", "eu")),
                RecordAccessPolicy.forRegister(Price.class).appliesTo(TestRole.READER.name())
                        .read(RecordScope.eq("region", "eu"))), GRANTS));
        access = new AccessService(registry, GRANTS);
        query = new CatalogQueryService(registry, jdbi, scopes, access);
    }

    Jdbi createJdbi() {
        var ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:list_export_" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        dataSource = ds;
        return Jdbi.create(new SpringConnectionFactory(ds));
    }

    @Test
    void writesAllMatchingAuthorizedRowsInColumnAndSortOrderAcrossKeysetWindows() throws IOException {
        jdbi.useHandle(h -> {
            try (var batch = h.prepareBatch(insertSql())) {
                for (int i = 1; i <= 501; i++) {
                    batch.bind("id", UUID.randomUUID()).bind("code", String.format(Locale.ROOT, "C-%03d", i))
                            .bind("description", "match").bind("region", "eu").bind("tier", "gold").add();
                }
                batch.execute();
            }
        });
        insert("C-999", "match", "us", "gold"); // record policy
        insert("C-998", "match", "eu", "silver"); // column filter
        insert("C-997", "other", "eu", "gold"); // search

        var export = export(501);
        var bytes = new ByteArrayOutputStream();
        ListExportWriter.writeXlsx(bytes, export.headings(), export.rows());
        try (var workbook = new XSSFWorkbook(new ByteArrayInputStream(bytes.toByteArray()))) {
            var sheet = workbook.getSheetAt(0);
            assertThat(sheet.getPhysicalNumberOfRows()).isEqualTo(502);
            assertThat(sheet.getRow(0).getCell(0).getStringCellValue()).isEqualTo("Opened");
            assertThat(sheet.getRow(0).getCell(1).getStringCellValue()).isEqualTo("Code");
            assertThat(sheet.getRow(0).getCell(2).getStringCellValue()).isEqualTo("Amount");
            var first = sheet.getRow(1);
            assertThat(DateUtil.isCellDateFormatted(first.getCell(0))).isTrue();
            assertThat(first.getCell(0).getLocalDateTimeCellValue()).isEqualTo(OPENED.atStartOfDay());
            assertThat(first.getCell(2).getNumericCellValue()).isEqualTo(42.25);
            for (int i = 1; i <= 501; i++) {
                assertThat(sheet.getRow(i).getCell(1).getStringCellValue())
                        .isEqualTo(String.format(Locale.ROOT, "C-%03d", 502 - i));
            }
        }
        var grouped = EntityListExport.catalog(query, access, READER, client.logicalName(), TERMS, COLUMNS,
                501, new EntityListExport.Grouping("opened_on", "month"));
        assertThat(grouped.rows()).hasSize(502).first().isEqualTo(java.util.Arrays.asList("2026-11", null, null));
    }

    @Test
    void registerExportRetainsAllSortCriteriaAndRejectsAnInvalidSecondaryKey() {
        var registerQuery = new RegisterQueryService(registry, jdbi, scopes, access);
        var terms = new EntityListExport.Query("-amount,site", false, null, null, null,
                NONE, NONE, NONE, NONE, NONE, NONE, null);
        assertThat(EntityListExport.register(registerQuery, access, ADMIN, Map.of(), stock.logicalName(),
                terms, List.of(new EntityListExport.Column("site", "Site")), 10, false, null).rows()).isEmpty();
        var logical = new EntityListExport.Query("period,-movementType,amount", false, null, null, null,
                NONE, NONE, NONE, NONE, NONE, NONE, null);
        assertThat(EntityListExport.register(registerQuery, access, ADMIN, Map.of("RECEIPT", "Receipt", "EXPENSE", "Expense"),
                stock.logicalName(), logical, List.of(new EntityListExport.Column("site", "Site")), 10, true, null).rows()).isEmpty();
        var invalid = new EntityListExport.Query("amount,not_a_column", false, null, null, null,
                NONE, NONE, NONE, NONE, NONE, NONE, null);
        assertThatThrownBy(() -> EntityListExport.register(registerQuery, access, ADMIN, Map.of(), stock.logicalName(),
                invalid, List.of(new EntityListExport.Column("site", "Site")), 10, false, null))
                .isInstanceOf(ServiceException.class);
    }

    @Test
    void rejectsLargerResultsAndAllowsAnEmptyResult() {
        assertThat(export(1).rows()).isEmpty();
        insert("C-001", "match", "eu", "gold");
        insert("C-002", "match", "eu", "gold");
        assertThatThrownBy(() -> export(1).rows().iterator().hasNext())
                .isInstanceOfSatisfying(ServiceException.class,
                        e -> assertThat(e.status()).isEqualTo(ServiceException.Status.PAYLOAD_TOO_LARGE));
    }

    @Test
    void enforcesTheRowCapBeyondManyWindowsWithoutTruncating() {
        jdbi.useHandle(h -> {
            try (var batch = h.prepareBatch(insertSql())) {
                for (int i = 1; i <= 10_001; i++) {
                    batch.bind("id", UUID.randomUUID()).bind("code", String.format(Locale.ROOT, "C-%05d", i))
                            .bind("description", "match").bind("region", "eu").bind("tier", "gold").add();
                }
                batch.execute();
            }
        });
        assertThatThrownBy(() -> {
            for (var ignored : export(10_000).rows()) { /* consume every window */ }
        }).isInstanceOfSatisfying(ServiceException.class,
                error -> assertThat(error.status()).isEqualTo(ServiceException.Status.PAYLOAD_TOO_LARGE));
        int count = 0;
        for (var ignored : export(10_001).rows()) count++;
        assertThat(count).isEqualTo(10_001);
    }

    @Test
    void cannotSelectSecretFieldsEvenForAdministrators() {
        assertThatThrownBy(() -> EntityListExport.catalog(query, access,
                ADMIN, client.logicalName(), TERMS,
                List.of(new EntityListExport.Column("token", "Token")), 100))
                .isInstanceOfSatisfying(ServiceException.class,
                        e -> assertThat(e.status()).isEqualTo(ServiceException.Status.BAD_REQUEST));
    }

    @ParameterizedTest
    @ValueSource(strings = {"csv", "xlsx"})
    void skipsSecretColumnsWithoutFailingTheOtherColumns(String format) throws Exception {
        insert("C-001", "match", "eu", "gold");
        var mvc = exportMvc(10_000);
        var response = mvc.perform(post("/api/list/export/catalogs/{name}", client.logicalName())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
                                "format", format, "columns", List.of(
                                        new EntityListExport.Column("token", "Token"),
                                        new EntityListExport.Column("amount", "Amount"),
                                        new EntityListExport.Column("_code", "Code")),
                                "query", Map.of("sort", List.of("_code"), "dir", List.of("asc"))))))
                .andExpect(status().isOk()).andReturn().getResponse();
        var cells = exportCells(format, response.getContentAsByteArray());
        assertThat(cells.getFirst()).containsExactly("Amount", "Code");
        assertThat(cells).hasSize(2);
        assertThat(cells.get(1).get(1)).isEqualTo("C-001");
        assertThat(cells.toString()).doesNotContain("Token", "secret-value");
    }

    @ParameterizedTest
    @CsvSource({"csv,asc", "csv,desc", "xlsx,asc", "xlsx,desc"})
    void informationExportUsesTheSameFilteredSortedLatestRowsAsTheGrid(String format, String direction) throws Exception {
        insertPrice("A", 1, "10", "eu");
        insertPrice("A", 3, "30", "eu");
        insertPrice("A", 5, "99", "eu");
        insertPrice("B", 1, "40", "eu");
        insertPrice("B", 3, "5", "eu"); // Filter the current value, not the older matching 40.
        insertPrice("C", 2, "35", "us"); // Outside the caller's record scope.
        insertPrice("D", 5, "45", "eu"); // After the selected date.
        insertPrice("E", 2, "25", "eu");
        var mvc = exportMvc(10_000);
        var params = Map.of("at", List.of("2026-01-04T23:59:59.999999"),
                "sort", List.of("amount"), "dir", List.of(direction),
                "in", List.of("site,A", "site,B", "site,C", "site,D", "site,E"),
                "ge", List.of("amount,20"), "le", List.of("amount,50"),
                "where", List.of("{\"region\":\"eu\"}"));
        var gridRequest = org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .get("/api/list/information-registers/export_prices");
        params.forEach((key, values) -> gridRequest.param(key, values.toArray(String[]::new)));
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var grid = json.readTree(mvc.perform(gridRequest).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray()).get("rows");
        List<String> gridSites = new ArrayList<>();
        grid.forEach(row -> gridSites.add(row.get("site").asText()));
        assertThat(gridSites).containsExactlyElementsOf(direction.equals("asc") ? List.of("E", "A") : List.of("A", "E"));
        var response = mvc.perform(post("/api/list/export/information-registers/export_prices")
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                                "format", format, "columns", List.of(
                                        new EntityListExport.Column("site", "Site"),
                                        new EntityListExport.Column("token", "Token"),
                                        new EntityListExport.Column("amount", "Amount")), "query", params))))
                .andExpect(status().isOk()).andReturn().getResponse();
        var cells = exportCells(format, response.getContentAsByteArray());
        assertThat(cells.getFirst()).containsExactly("Site", "Amount");
        assertThat(cells.subList(1, cells.size()).stream().map(row -> row.getFirst()).toList())
                .containsExactlyElementsOf(gridSites);
        assertThat(cells.toString()).doesNotContain("Token", "secret-value");
    }

    @Test
    void informationHistoryPreservesDateAndNumericFiltersAndRejectsInvalidOptions() throws Exception {
        insertPrice("A", 1, "10", "eu");
        insertPrice("A", 2, "25", "eu");
        insertPrice("B", 3, "30", "eu");
        insertPrice("C", 3, "35", "us");
        var mvc = exportMvc(10_000);
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var columns = List.of(new EntityListExport.Column("site", "Site"), new EntityListExport.Column("amount", "Amount"));
        var params = Map.of("ge", List.of("_period,2026-01-02", "amount,20"),
                "le", List.of("_period,2026-01-03"), "sort", List.of("amount"), "dir", List.of("desc"));
        var response = mvc.perform(post("/api/list/export/information-registers/export_prices")
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                                "format", "csv", "columns", columns, "query", params))))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(exportCells("csv", response.getContentAsByteArray()).stream().skip(1).map(row -> row.getFirst()).toList())
                .containsExactly("B", "A");
        for (var invalid : List.of(Map.of("at", List.of("invalid")), Map.of("sort", List.of("token")),
                Map.of("where", List.of("{\"token\":\"secret-value\"}")))) {
            mvc.perform(post("/api/list/export/information-registers/export_prices")
                            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                                    "format", "csv", "columns", columns, "query", invalid))))
                    .andExpect(status().isBadRequest()).andExpect(header().doesNotExist("Content-Disposition"));
        }
        mvc.perform(post("/api/list/export/information-registers/export_current")
                        .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                                "format", "csv", "columns", columns, "query", Map.of("at", List.of("2026-01-04T00:00:00"))))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void informationLatestDrainsMultipleWindowsAndEnforcesTheExportCap() throws Exception {
        jdbi.useHandle(handle -> {
            try (var batch = handle.prepareBatch("INSERT INTO inforeg_export_prices (_id,_period,site,region,amount)"
                    + " VALUES (:id,:period,:site,'eu',:amount)")) {
                for (int i = 0; i < 501; i++) {
                    for (int day = 1; day <= 2; day++) {
                        batch.bind("id", UUID.randomUUID()).bind("period", LocalDateTime.of(2026, 1, day, 0, 0))
                                .bind("site", "S" + i).bind("amount", BigDecimal.valueOf(i + day * 1000L)).add();
                    }
                }
                batch.execute();
            }
        });
        String body = new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
                "format", "csv", "columns", List.of(new EntityListExport.Column("amount", "Amount")),
                "query", Map.of("at", List.of("2026-01-03T00:00:00"), "sort", List.of("amount"),
                        "dir", List.of("asc"), "limit", List.of("1"), "cursor", List.of("ignored-page-position"))));
        var response = exportMvc(501).perform(post("/api/list/export/information-registers/export_prices")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andReturn().getResponse();
        var cells = exportCells("csv", response.getContentAsByteArray());
        assertThat(cells).hasSize(502);
        assertThat(new BigDecimal(cells.get(1).getFirst())).isEqualByComparingTo("2000");
        assertThat(new BigDecimal(cells.get(501).getFirst())).isEqualByComparingTo("2500");
        exportMvc(500).perform(post("/api/list/export/information-registers/export_prices")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isPayloadTooLarge()).andExpect(header().doesNotExist("Content-Disposition"));
    }

    @Test
    void informationHistoryAcceptsLegacyBoundsAndAllColumnFilterChannels() throws Exception {
        insertPrice("AA", 1, "10", "eu");
        insertPrice("AA", 2, "20", "eu");
        insertPrice("AB", 2, "30", "eu");
        var body = new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
                "format", "csv", "columns", List.of(new EntityListExport.Column("site", "Site")),
                "query", Map.of("from", List.of("2026-01-02T00:00:00"), "to", List.of("2026-01-02T23:59:59"),
                        "eq", List.of("region,eu"), "like", List.of("site,A"), "prefix", List.of("site,AA"))));
        var response = exportMvc(100).perform(post("/api/list/export/information-registers/ExportPrices")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(exportCells("csv", response.getContentAsByteArray())).containsExactly(List.of("Site"), List.of("AA"));
    }

    @Test
    void nonperiodicInformationRegisterExportsCurrentRowsAndEmptyResults() throws Exception {
        jdbi.useHandle(h -> h.execute("INSERT INTO inforeg_export_current (_id,site,amount) VALUES (?, 'A', 10)",
                UUID.randomUUID()));
        var mvc = exportMvc(100);
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        for (String site : List.of("A", "absent")) {
            var body = json.writeValueAsString(Map.of("format", "csv", "columns", List.of(
                    new EntityListExport.Column("site", "Site")), "query", Map.of("eq", List.of("site," + site))));
            var response = mvc.perform(post("/api/list/export/information-registers/export_current")
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk()).andReturn().getResponse();
            var rows = exportCells("csv", response.getContentAsByteArray());
            assertThat(rows).hasSize(site.equals("A") ? 2 : 1);
        }
    }

    private void insertPrice(String site, int day, String amount, String region) {
        jdbi.useHandle(handle -> handle.createUpdate("INSERT INTO inforeg_export_prices"
                        + " (_id,_period,site,region,amount,token) VALUES (:id,:period,:site,:region,:amount,'secret-value')")
                .bind("id", UUID.randomUUID()).bind("period", LocalDateTime.of(2026, 1, day, 0, 0))
                .bind("site", site).bind("region", region).bind("amount", new BigDecimal(amount)).execute());
    }

    private MockMvc exportMvc(int cap) {
        var properties = new WebProperties();
        properties.getList().setExportRoles(List.of("READER"));
        properties.getList().setExportRowLimit(cap);
        var journal = new ListExportJournal(jdbi);
        journal.initialize();
        var information = new InformationRegisterQueryService(registry, jdbi, scopes, access);
        var controller = new ListExportController(query, null, null, information, access,
                new UiMessages(Map.of()), properties, journal, new DataSourceTransactionManager(dataSource));
        var list = new InformationRegisterListController(registry, information, access,
                org.mockito.Mockito.mock(ResolvedMetadataService.class), new UiMessages(Map.of()));
        return MockMvcBuilders.standaloneSetup(controller, list).setControllerAdvice(new OnnoExceptionHandler(), new OnnoFrameworkExceptionHandler(new OnnoExceptionHandler()))
                .setCustomArgumentResolvers(AccessSubjectArgumentResolver.fixed(READER)).build();
    }

    private static List<List<String>> exportCells(String format, byte[] bytes) throws IOException {
        if (format.equals("csv")) {
            try (var parser = org.apache.commons.csv.CSVFormat.RFC4180.parse(
                    new java.io.StringReader(new String(bytes, StandardCharsets.UTF_8)))) {
                return parser.getRecords().stream().map(record -> record.toList()).toList();
            }
        }
        try (var workbook = new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            var rows = new ArrayList<List<String>>();
            var formatter = new org.apache.poi.ss.usermodel.DataFormatter(Locale.ROOT);
            for (var row : workbook.getSheetAt(0)) {
                var cells = new ArrayList<String>();
                for (var cell : row) cells.add(formatter.formatCellValue(cell));
                rows.add(cells);
            }
            return rows;
        }
    }

    @Test
    void requiresAnEntityGrantAndAppliesDenyPoliciesToGrantedRoles() {
        var guest = AccessSubject.user("guest", Set.of(TestRole.GUEST.name()));
        assertThatThrownBy(() -> EntityListExport.catalog(query, access,
                guest, client.logicalName(), TERMS, COLUMNS, 100))
                .isInstanceOfSatisfying(ServiceException.class,
                        e -> assertThat(e.status()).isEqualTo(ServiceException.Status.FORBIDDEN));

        assertThat(access.canRead(ADMIN, client)).isTrue();
        EntityAccessPolicy denyRead = (roles, type, name, write) -> false;
        var restrictedAccess = new AccessService(registry, GRANTS, () -> List.of(denyRead));
        var restrictedQuery = new CatalogQueryService(registry, jdbi, scopes, restrictedAccess);
        assertThatThrownBy(() -> EntityListExport.catalog(restrictedQuery, restrictedAccess,
                ADMIN, client.logicalName(), TERMS, COLUMNS, 100))
                .isInstanceOfSatisfying(ServiceException.class,
                        e -> assertThat(e.status()).isEqualTo(ServiceException.Status.FORBIDDEN));
    }

    @Test
    void downloadAppliesGroupingAndRolesAndJournalsOnlyPreparedFiles() throws Exception {
        insert("C-001", "match", "eu", "gold");
        insert("C-002", "match", "eu", "silver");
        insert("C-003", "match", "eu", null);
        insert("C-004", "match", "us", "gold");
        var properties = new WebProperties();
        var journal = new ListExportJournal(jdbi);
        journal.initialize();
        var controller = new ListExportController(query, null, null, null, access, new UiMessages(java.util.Map.of()),
                properties, journal, new DataSourceTransactionManager(dataSource));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new OnnoExceptionHandler(), new OnnoFrameworkExceptionHandler(new OnnoExceptionHandler()))
                .setCustomArgumentResolvers(AccessSubjectArgumentResolver.fixed(READER)).build();
        String body = """
                {"format":"csv","columns":[{"key":"_code","label":"Code"}],
                 "query":{"q":["match"],"sort":["_code"],"dir":["desc"]},"groupBy":"tier"}
                """;
        String route = "/api/list/export/catalogs/{name}";
        mvc.perform(post(route, client.logicalName()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        properties.getList().setExportRoles(List.of("ROLE_READER"));
        var result = mvc.perform(post(route, client.logicalName()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andReturn().getResponse();
        assertThat(result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8).lines()).containsExactly(
                "Code", "gold", "C-001", "silver", "C-002", "—", "C-003");

        properties.getList().setExportRowLimit(2);
        var overCap = mvc.perform(post(route, client.logicalName()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().is(413)).andReturn().getResponse();
        assertThat(overCap.getHeader("Content-Disposition")).isNull();
        List<String> actors = jdbi.withHandle(h -> h.createQuery("SELECT actor FROM onno_list_export_journal")
                .mapTo(String.class).list());
        assertThat(actors).containsExactly(READER.username());
    }

    @Test
    void downloadKeepsOneSnapshotWhenSortValuesChangeBetweenWindows() throws Exception {
        jdbi.useHandle(h -> {
            try (var batch = h.prepareBatch(insertSql())) {
                for (int i = 1; i <= 501; i++) {
                    batch.bind("id", UUID.randomUUID()).bind("code", String.format(Locale.ROOT, "C-%03d", i))
                            .bind("description", "match").bind("region", "eu").bind("tier", "gold").add();
                }
                batch.execute();
            }
        });
        var changed = new java.util.concurrent.atomic.AtomicBoolean();
        jdbi.setSqlLogger(new org.jdbi.v3.core.statement.SqlLogger() {
            @Override
            public void logAfterExecution(org.jdbi.v3.core.statement.StatementContext context) {
                String sql = context.getRenderedSql();
                if (sql.contains(client.tableName()) && sql.contains("LIMIT") && changed.compareAndSet(false, true)) {
                    // An independent connection simulates another user's committed edit after page 1.
                    try (var connection = dataSource.getConnection(); var statement = connection.createStatement()) {
                        statement.executeUpdate("UPDATE " + client.tableName() + " SET _code='ZZZ' WHERE _code='C-001'");
                    } catch (java.sql.SQLException error) {
                        throw new IllegalStateException(error);
                    }
                }
            }
        });
        var properties = new WebProperties();
        properties.getList().setExportRoles(List.of("READER"));
        var journal = new ListExportJournal(jdbi);
        journal.initialize();
        var controller = new ListExportController(query, null, null, null, access, new UiMessages(java.util.Map.of()),
                properties, journal, new DataSourceTransactionManager(dataSource));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new OnnoExceptionHandler(), new OnnoFrameworkExceptionHandler(new OnnoExceptionHandler()))
                .setCustomArgumentResolvers(AccessSubjectArgumentResolver.fixed(READER)).build();
        var response = mvc.perform(post("/api/list/export/catalogs/{name}", client.logicalName())
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"format":"csv","columns":[{"key":"_code","label":"Code"}],
                     "query":{"sort":["_code"],"dir":["asc"]}}
                    """))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(changed).isTrue();
        var codes = response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8).lines().skip(1).toList();
        assertThat(codes).hasSize(501).doesNotHaveDuplicates().doesNotContain("ZZZ");
        assertThat(codes.getFirst()).isEqualTo("C-001");
        assertThat(codes.getLast()).isEqualTo("C-501");
    }

    @Test
    void rejectsMalformedAndUnknownParametersWithoutPreparingAFile() throws Exception {
        var properties = new WebProperties();
        properties.getList().setExportRoles(List.of("READER"));
        var journal = new ListExportJournal(jdbi);
        journal.initialize();
        var controller = new ListExportController(query, null, null, null, access,
                new UiMessages(java.util.Map.of()), properties, journal, new DataSourceTransactionManager(dataSource));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new OnnoExceptionHandler(), new OnnoFrameworkExceptionHandler(new OnnoExceptionHandler()))
                .setCustomArgumentResolvers(AccessSubjectArgumentResolver.fixed(READER)).build();
        for (String body : List.of(
                "{}",
                "{\"format\":\"pdf\",\"columns\":[{\"key\":\"_code\",\"label\":\"Code\"}]}",
                "{\"format\":\"csv\",\"columns\":[]}",
                "{\"format\":\"csv\",\"columns\":[null]}",
                "{\"format\":\"csv\",\"columns\":[{\"key\":\"unknown\",\"label\":\"Code\"}]}",
                "{\"format\":\"csv\",\"columns\":[{\"key\":\"token\",\"label\":\"Secret\"}]}",
                "{\"format\":\"csv\",\"columns\":[{\"key\":\"_code\",\"label\":\"Code\"}],\"groupBy\":\"token\"}",
                "{\"format\":\"csv\",\"columns\":[{\"key\":\"_code\",\"label\":\"Code\"}],\"query\":{\"q\":[null]}}"
        )) {
            var response = mvc.perform(post("/api/list/export/catalogs/{name}", client.logicalName())
                    .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andReturn().getResponse();
            assertThat(response.getHeader("Content-Disposition")).isNull();
        }
        Long count = jdbi.withHandle(h -> h.createQuery("SELECT COUNT(*) FROM onno_list_export_journal")
                .mapTo(Long.class).one());
        assertThat(count).isZero();
    }

    @Test
    void exportsFilteredRegisterMovementsAndBalances() {
        jdbi.useHandle(h -> {
            h.execute("INSERT INTO " + stock.tableName()
                    + " (_id,_period,_active,_movement_type,site,amount) VALUES "
                    + "(?, TIMESTAMP '2026-11-16 01:00:00',true,'RECEIPT','A',8),"
                    + "(?, TIMESTAMP '2026-11-16 02:00:00',true,'EXPENSE','B',5)",
                    UUID.randomUUID(), UUID.randomUUID());
            h.execute("INSERT INTO " + stock.totalsTableName() + " (site,amount) VALUES ('A',8),('B',5)");
        });
        var registers = new RegisterQueryService(registry, jdbi, scopes, access);
        var messages = new UiMessages(java.util.Map.of());
        var terms = new EntityListExport.Query("amount", false, null, null, null,
                NONE, NONE, NONE, NONE, NONE, NONE, "{\"site\":\"A\"}");
        var movementColumns = List.of(new EntityListExport.Column("_period", "Period"),
                new EntityListExport.Column("_movement_type", "Type"));
        var movements = EntityListExport.register(registers, access, ADMIN, java.util.Map.of("RECEIPT", messages.get("register.receipt"), "EXPENSE", messages.get("register.expense")),
                stock.logicalName(), terms, movementColumns, 5, true, null);
        assertThat(movements.rows()).containsExactly(List.of(OPENED.atTime(1, 0), messages.get("register.receipt")));
        var balanceColumns = List.of(new EntityListExport.Column("site", "Site"),
                new EntityListExport.Column("amount", "Amount"));
        var balances = EntityListExport.register(registers, access, ADMIN, java.util.Map.of("RECEIPT", messages.get("register.receipt"), "EXPENSE", messages.get("register.expense")),
                stock.logicalName(), terms, balanceColumns, 5, false, null);
        assertThat(balances.rows()).singleElement().satisfies(row -> {
            assertThat(row.get(0)).isEqualTo("A");
            assertThat((BigDecimal) row.get(1)).isEqualByComparingTo("8");
        });
    }

    private EntityListExport.Data export(int cap) {
        return EntityListExport.catalog(query, access, READER, client.logicalName(), TERMS, COLUMNS, cap);
    }

    private void insert(String code, String description, String region, String tier) {
        jdbi.useHandle(h -> h.createUpdate(insertSql())
                .bind("id", UUID.randomUUID()).bind("code", code).bind("description", description)
                .bind("region", region).bind("tier", tier).execute());
    }

    private String insertSql() {
        return "INSERT INTO " + client.tableName()
                + " (_id, _code, _description, _deletion_mark, region, tier, opened_on, amount, token)"
                + " VALUES (:id, :code, :description, false, :region, :tier, DATE '2026-11-16', 42.25, 'internal')";
    }
}
