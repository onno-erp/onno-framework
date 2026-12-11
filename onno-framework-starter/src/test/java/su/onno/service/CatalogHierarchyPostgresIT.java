package su.onno.service;

import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.PostgreSQLContainer;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/** The same repository/command contract on PostgreSQL, isolated in a fresh schema per test. */
class CatalogHierarchyPostgresIT extends CatalogHierarchyWriteTest {

    private static PostgreSQLContainer<?> container;
    private static String url;
    private static String username;
    private static String password;
    private String schema;

    @BeforeAll static void postgres() {
        // A disposable external server also lets this contract run on machines without Docker.
        url = System.getenv("ONNO_TEST_POSTGRES_URL");
        if (url != null && !url.isBlank()) {
            username = System.getenv("ONNO_TEST_POSTGRES_USER");
            password = System.getenv("ONNO_TEST_POSTGRES_PASSWORD");
        } else {
            assumeTrue(DockerClientFactory.instance().isDockerAvailable(), "PostgreSQL requires Docker or an external test server");
            container = new PostgreSQLContainer<>("postgres:16-alpine");
            container.start();
            url = container.getJdbcUrl();
            username = container.getUsername();
            password = container.getPassword();
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void repeatableReadCannotDeleteOrDemoteAFolderAfterAChildCommits(boolean deleting) throws Exception {
        Node folder = new Node();
        folder.setFolder(true);
        stack.store().inTransaction(() -> stack.store().save(folder));
        Node child = new Node();
        child.setParent(su.onno.types.Ref.of(Node.class, folder.getId()));
        var transaction = new TransactionTemplate(stack.context().getBean(PlatformTransactionManager.class));
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        try (var executor = Executors.newSingleThreadExecutor()) {
            Throwable failure = catchThrowable(() -> transaction.executeWithoutResult(status -> {
                Node snapshot = stack.store().find(Node.class, folder.getId());
                try {
                    executor.submit(() -> stack.store().inTransaction(() -> stack.store().save(child)))
                            .get(10, TimeUnit.SECONDS);
                } catch (Exception error) { throw new IllegalStateException(error); }
                if (deleting) stack.store().delete(snapshot);
                else {
                    snapshot.setFolder(false);
                    stack.store().save(snapshot);
                }
            }));
            assertThat(failure).isNotNull();
            Throwable cause = failure;
            while (!(cause instanceof SQLException) && cause.getCause() != null) cause = cause.getCause();
            assertThat(cause).isInstanceOfSatisfying(SQLException.class,
                    sql -> assertThat(sql.getSQLState()).isEqualTo("40001"));
        }
        Node stored = stack.store().find(Node.class, folder.getId());
        assertThat(stored.isFolder()).isTrue();
        assertThat(stored.isDeletionMark()).isFalse();
        assertThat(stored.getVersion()).isEqualTo(folder.getVersion());
        assertThat(stack.store().find(Node.class, child.getId()).isDeletionMark()).isFalse();
    }

    @Override protected DataSource dataSource() {
        schema = "hierarchy_" + UUID.randomUUID().toString().replace("-", "");
        Jdbi.create(new DriverManagerDataSource(url, username, password))
                .useHandle(handle -> handle.execute("CREATE SCHEMA " + schema));
        return new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?")
                + "currentSchema=" + schema, username, password);
    }

    @AfterEach void dropSchema() {
        if (schema != null) {
            Jdbi.create(new DriverManagerDataSource(url, username, password))
                    .useHandle(handle -> handle.execute("DROP SCHEMA " + schema + " CASCADE"));
        }
    }

    @AfterAll static void stopPostgres() {
        if (container != null) container.stop();
    }
}
