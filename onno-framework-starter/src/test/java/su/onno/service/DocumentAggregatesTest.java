package su.onno.service;

import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.Test;
import su.onno.access.AccessSubject;
import su.onno.annotations.Attribute;
import su.onno.annotations.Document;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.DocumentObject;
import su.onno.schema.SchemaGenerator;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class DocumentAggregatesTest {

    @Document(name = "RevenueOrders")
    static class Order extends DocumentObject {
        @Attribute(precision = 15, scale = 2)
        private BigDecimal total;
    }

    @Test
    void documentPageAndCountIncludeTheLastDay() {
        var jdbi = Jdbi.create("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        var registry = new MetadataRegistry();
        var orders = new MetadataScanner(new DefaultNamingStrategy()).scanDocument(Order.class);
        registry.registerDocument(orders);
        new SchemaGenerator(registry).execute(jdbi);
        jdbi.useHandle(h -> {
            for (String date : List.of("2026-03-31T15:00", "2026-04-01T00:00")) {
                h.execute("INSERT INTO " + orders.tableName() + " (_id, _date) VALUES (?, ?)",
                        UUID.randomUUID(), java.time.LocalDateTime.parse(date));
            }
        });

        var query = new DocumentQueryService(registry, jdbi);
        var subject = AccessSubject.system();
        String day = "2026-03-31";
        var page = query.keysetPage(subject, orders, null, 10, null, false, null, day, day,
                null, null, null, null, null, null, null);
        assertThat(page.rows()).hasSize(1);
        assertThat(query.count(subject, orders, null, day, day,
                null, null, null, null, null, null, null)).isEqualTo(1);
    }

    @Test
    void postedRevenueIncludesOnlyPostedOrders() {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        Jdbi jdbi = Jdbi.create(ds);

        var registry = new MetadataRegistry();
        var scanner = new MetadataScanner(new DefaultNamingStrategy());
        var descriptor = scanner.scanDocument(Order.class);
        registry.registerDocument(descriptor);
        new SchemaGenerator(registry).execute(jdbi);

        jdbi.useHandle(handle -> {
            String insert = "INSERT INTO " + descriptor.tableName()
                    + " (_id, _posted, total) VALUES (:id, :posted, :total)";

            handle.createUpdate(insert)
                    .bind("id", UUID.randomUUID())
                    .bind("posted", true)
                    .bind("total", new BigDecimal("100"))
                    .execute();

            handle.createUpdate(insert)
                    .bind("id", UUID.randomUUID())
                    .bind("posted", false)
                    .bind("total", new BigDecimal("250"))
                    .execute();
        });

        var query = new DocumentQueryService(registry, jdbi);

        BigDecimal allRevenue = total(query, descriptor, null);
        BigDecimal postedRevenue = total(query, descriptor, "{\"posted\":true}");

        assertThat(allRevenue).isEqualByComparingTo("350");
        assertThat(postedRevenue).isEqualByComparingTo("100");
    }

    @SuppressWarnings("unchecked")
    private static BigDecimal total(DocumentQueryService query, su.onno.metadata.DocumentDescriptor descriptor,
                                    String where) {
        Map<String, Object> result = query.aggregateBuckets(AccessSubject.system(), descriptor,
                new AggregateBuckets.Request("sum", "total", null, null, null, null, null, where, null, null, null));
        List<Map<String, Object>> buckets = (List<Map<String, Object>>) result.get("buckets");
        return buckets.isEmpty() ? BigDecimal.ZERO : new BigDecimal(buckets.getFirst().get("value").toString());
    }
}
