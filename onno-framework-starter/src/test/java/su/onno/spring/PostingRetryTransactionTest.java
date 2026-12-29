package su.onno.spring;

import su.onno.annotations.Document;
import su.onno.lifecycle.Postable;
import su.onno.metadata.MetadataRegistry;
import su.onno.model.DocumentObject;
import su.onno.posting.PostingContext;
import su.onno.posting.PostingEngine;
import su.onno.posting.PostingRetryPolicy;

import org.h2.jdbcx.JdbcDataSource;
import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.spring5.SpringConnectionFactory;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.SQLException;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * The starter's {@code Jdbi} joins an ambient Spring transaction. A deadlock or serialization
 * failure ended that transaction, so repeating the posting inside it could only fail again.
 */
class PostingRetryTransactionTest {

    @Document(name = "AbortedOrders")
    public static class AbortedOrder extends DocumentObject implements Postable {
        @Override
        public void handlePosting(PostingContext context) {
            throw new IllegalStateException(new SQLException("deadlock detected", "40P01"));
        }
    }

    @Test
    void repeatsOnlyOutsideAnAmbientSpringTransaction() {
        JdbcDataSource dataSource = new JdbcDataSource();
        dataSource.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        PostingEngine engine = new PostingEngine(
                Jdbi.create(new SpringConnectionFactory(dataSource)), new MetadataRegistry(), Map.of());
        engine.setRetryPolicy(new PostingRetryPolicy(4, Duration.ZERO, Duration.ZERO));
        var transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));

        // Mutable state is reset between attempts, so the runs are counted outside the document.
        int[] runs = {0};
        AbortedOrder order = new AbortedOrder() {
            @Override
            public void handlePosting(PostingContext context) {
                runs[0]++;
                super.handlePosting(context);
            }
        };

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> engine.post(order)))
                .isInstanceOf(IllegalStateException.class);
        assertThat(runs[0]).isEqualTo(1);

        assertThatThrownBy(() -> engine.post(order)).isInstanceOf(IllegalStateException.class);
        assertThat(runs[0]).isEqualTo(1 + 4);
    }
}
