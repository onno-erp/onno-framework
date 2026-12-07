package su.onno.web.media;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;
import su.onno.access.*;
import su.onno.annotations.*;
import su.onno.metadata.*;
import su.onno.model.CatalogObject;
import su.onno.schema.SchemaGenerator;
import su.onno.service.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class MediaAccessTest {
    enum TestRole implements RoleKey { WRITER, READER }

    private static final RoleGrants GRANTS = RoleGrants.of(TestRole.class)
            .role(TestRole.WRITER, r -> r.write(Record.class))
            .role(TestRole.READER, r -> r.read(Record.class));

    // Fixture fields are read reflectively by MetadataScanner, not by test code.
    @SuppressWarnings("unused")
    @Catalog(name = "MediaRecords")
    static class Record extends CatalogObject {
        @Attribute private String tenant;
        @Attribute private String cover;
        @Attribute(length = 4000) private String gallery;
    }

    private final UUID id = UUID.randomUUID();
    private final AccessSubject alice = AccessSubject.user("alice", Set.of("WRITER"));
    private final AccessSubject bob = AccessSubject.user("bob", Set.of("WRITER"));
    private final AccessSubject reader = AccessSubject.user("alice", Set.of("READER"));
    private final MediaOwner owner = new MediaOwner("catalogs", "media_records", id);
    private Jdbi db;
    private MetadataRegistry registry;
    private RecordAccess records;
    private WebProperties web;
    private MediaAccessService access;
    private String table;

    @BeforeEach void setup() {
        db = Jdbi.create("jdbc:h2:mem:media" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        registry = new MetadataRegistry();
        var desc = new MetadataScanner(new DefaultNamingStrategy()).scan(Record.class);
        registry.registerCatalog(desc);
        new SchemaGenerator(registry).execute(db);
        table = desc.tableName();
        db.useHandle(h -> h.execute("INSERT INTO " + table + " (_id, _deletion_mark, tenant) VALUES (?, FALSE, 'alice')", id));
        var policies = new RecordPolicies(registry, List.of(RecordAccessPolicy.forCatalog(Record.class)
                .appliesTo("WRITER", "READER").read(RecordScope.eq("tenant", Subject.username()))));
        records = new RecordAccess(new RecordScopeCompiler(policies), new AccessService(registry, GRANTS), db, false);
        web = new WebProperties();
        access = restarted();
    }

    private MediaAccessService restarted() {
        return new MediaAccessService(db, registry, records, web, new MediaProperties(), List::of);
    }

    private void denied(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException)e).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test void ownerBindingSurvivesRestartAndNeverGrantsAccessByKeyAlone() {
        access.requireUpload(owner, alice, () -> "alice");
        access.bind("2026/file.png", owner);
        restarted().requireRead("2026/file.png", alice, () -> "alice");
        access.requireRead("2026/file.png", reader, () -> "alice");
        denied(() -> access.requireRead("2026/file.png", bob, () -> "bob"));
        denied(() -> access.requireUpload(owner, bob, () -> "bob"));
        denied(() -> access.requireUpload(owner, reader, () -> "alice"));
        denied(() -> access.requireRead("orphan.png", alice, () -> "alice"));
        denied(() -> access.requireRead("../file.png", alice, () -> "alice"));
        assertThatThrownBy(() -> access.bind("2026/file.png", new MediaOwner("catalogs", "MediaRecords", UUID.randomUUID())))
                .isInstanceOf(RuntimeException.class);
        access.requireRead("2026/file.png", alice, () -> "alice");
    }

    @Test void changedScopeAndDeletedOwnerRevokeAccessIncludingAdministrator() {
        access.bind("file.png", owner);
        db.useHandle(h -> h.execute("UPDATE " + table + " SET tenant = 'bob' WHERE _id = ?", id));
        denied(() -> access.requireRead("file.png", alice, () -> "alice"));
        access.requireRead("file.png", bob, () -> "bob");
        db.useHandle(h -> h.execute("UPDATE " + table + " SET _deletion_mark = TRUE WHERE _id = ?", id));
        denied(() -> access.requireRead("file.png", bob, () -> "bob"));
        denied(() -> access.requireRead("file.png", AccessSubject.user("admin", Set.of("ADMIN")), () -> "admin"));
    }

    @Test void deniedRequestsNeverTouchStorageAndReadOnlyBlocksUploads() {
        var storage = mock(MediaStorage.class);
        var controller = new MediaController(storage, new MediaProperties(), access);
        var file = new MockMultipartFile("file", "file.png", "image/png", new byte[]{1});
        denied(() -> controller.upload(file, owner.kind(), owner.name(), id, bob, () -> "bob"));
        access.bind("file.png", owner);
        denied(() -> controller.serve("/file.png", bob, () -> "bob"));
        web.setReadOnly(true);
        assertThatThrownBy(() -> controller.upload(file, owner.kind(), owner.name(), id, alice, () -> "alice"))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(e -> ((ResponseStatusException)e).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        verifyNoInteractions(storage);
    }

    @Test void missingOwnerAndMissingRecordCannotAuthorizeUploads() {
        denied(() -> access.requireUpload(null, alice, () -> "alice"));
        denied(() -> access.requireUpload(new MediaOwner("catalogs", "MediaRecords", UUID.randomUUID()), alice, () -> "alice"));
        denied(() -> access.requireUpload(new MediaOwner("catalogs", "Unknown", id), alice, () -> "alice"));
        denied(() -> access.requireUpload(owner, AccessSubject.user(null, Set.of()), null));
    }

    @Test void legacyReferencesBindToTheOneRecordThatHoldsThem() {
        UUID other = UUID.randomUUID();
        db.useHandle(h -> {
            h.execute("UPDATE " + table + " SET cover = '/api/media/2025/cover.png', "
                    + "gallery = '/api/media/2025/a.png\n/api/media/2025/shared.png' WHERE _id = ?", id);
            h.execute("INSERT INTO " + table + " (_id, _deletion_mark, tenant, cover, gallery) "
                    + "VALUES (?, FALSE, 'bob', '/api/media/2025/shared.png', 'https://example.test/x.png')", other);
        });
        access.bind("2025/a.png", owner);

        var report = access.bindReferencedRecords();

        assertThat(report.bound()).isEqualTo(1);
        assertThat(report.alreadyBound()).isEqualTo(1);
        // Two records hold it, so neither is trusted as the owner: it stays denied.
        assertThat(report.ambiguous()).containsExactly("2025/shared.png");
        access.requireRead("2025/cover.png", alice, () -> "alice");
        denied(() -> access.requireRead("2025/cover.png", bob, () -> "bob"));
        denied(() -> access.requireRead("2025/shared.png", alice, () -> "alice"));
        denied(() -> access.requireRead("2025/shared.png", bob, () -> "bob"));
        // Repeatable: a second run changes nothing.
        assertThat(access.bindReferencedRecords().bound()).isZero();
    }

    @Test void headAndGetShareTheGateOverHttp(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws Exception {
        var storage = new FilesystemMediaStorage(dir, "/api/media");
        var stored = storage.store(new java.io.ByteArrayInputStream(new byte[]{1, 2, 3}), "file.png", "image/png", 3);
        access.bind(stored.key(), owner);
        var controller = new MediaController(storage, new MediaProperties(), access);

        var asAlice = http(controller, alice);
        asAlice.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head("/api/media/" + stored.key()))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().string("Cache-Control", "no-store"));
        asAlice.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/media/" + stored.key()))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().bytes(new byte[]{1, 2, 3}));

        // Someone else who knows the URL, and a caller with no session, both see a missing file.
        for (var caller : List.<AccessSubject>of(bob, AccessSubject.user(null, Set.of()))) {
            var mvc = http(controller, caller);
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head("/api/media/" + stored.key()))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/media/" + stored.key()))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotFound());
        }
    }

    private static org.springframework.test.web.servlet.MockMvc http(MediaController controller, AccessSubject caller) {
        return org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controller)
                .setCustomArgumentResolvers(new org.springframework.web.method.support.HandlerMethodArgumentResolver() {
                    @Override public boolean supportsParameter(org.springframework.core.MethodParameter parameter) {
                        return AccessSubject.class.isAssignableFrom(parameter.getParameterType());
                    }
                    @Override public Object resolveArgument(org.springframework.core.MethodParameter parameter,
                            org.springframework.web.method.support.ModelAndViewContainer container,
                            org.springframework.web.context.request.NativeWebRequest request,
                            org.springframework.web.bind.support.WebDataBinderFactory binders) {
                        return caller;
                    }
                }).build();
    }
}
