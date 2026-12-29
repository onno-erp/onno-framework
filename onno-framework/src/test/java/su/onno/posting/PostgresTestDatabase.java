package su.onno.posting;

import org.jdbi.v3.core.Jdbi;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.PostgreSQLContainer;

import java.util.UUID;

import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * An empty schema on a real PostgreSQL: the disposable server named by {@code ONNO_TEST_POSTGRES_URL}
 * (with {@code _USER} and {@code _PASSWORD}) when set, else a container for the test JVM.
 */
final class PostgresTestDatabase implements AutoCloseable {

    private static PostgreSQLContainer<?> container;

    final Jdbi jdbi;
    final String url;
    final String username;
    final String password;
    private final Jdbi server;
    private final String schema = "posting_" + UUID.randomUUID().toString().replace("-", "");

    PostgresTestDatabase() {
        String external = System.getenv("ONNO_TEST_POSTGRES_URL");
        if (external != null && !external.isBlank()) {
            username = System.getenv("ONNO_TEST_POSTGRES_USER");
            password = System.getenv("ONNO_TEST_POSTGRES_PASSWORD");
        } else {
            external = container().getJdbcUrl();
            username = container.getUsername();
            password = container.getPassword();
        }
        server = Jdbi.create(external, username, password);
        server.useHandle(handle -> handle.execute("CREATE SCHEMA " + schema));
        url = external + (external.contains("?") ? "&" : "?") + "currentSchema=" + schema;
        jdbi = Jdbi.create(url, username, password);
    }

    private static synchronized PostgreSQLContainer<?> container() {
        assumeTrue(DockerClientFactory.instance().isDockerAvailable(),
                "PostgreSQL requires Docker or an external test server");
        if (container == null) {
            container = new PostgreSQLContainer<>("postgres:16-alpine");
            container.start();
        }
        return container;
    }

    @Override
    public void close() {
        server.useHandle(handle -> handle.execute("DROP SCHEMA " + schema + " CASCADE"));
    }
}
