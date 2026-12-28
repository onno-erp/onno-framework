package su.onno.web;

import su.onno.access.CorePermissions;
import su.onno.service.AccessService;
import su.onno.service.EntityNames;
import su.onno.service.RecordAccess;
import su.onno.service.RecordRoute;
import su.onno.service.RecordScopeCompiler;
import su.onno.service.ScopeClause;
import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.events.EntityChangedEvent;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.process.ProcessTasksChangedEvent;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import su.onno.types.InfrastructureTime;

import java.time.Clock;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

/**
 * Pushes entity-change notifications to browser {@link SseEmitter}s for live UI updates. It is one
 * listener of the framework's {@link EntityChangedEvent} — the single funnel both write paths (the
 * generic controllers and {@code repository.save}) publish to (issues #28, #29) — so the live stream
 * reflects programmatic saves too, not just back-office edits.
 *
 * <p><strong>Per-subscriber RBAC (#190).</strong> Each stream is keyed by the read-authorities its
 * viewer held at subscribe time, and an event is delivered only when those roles grant <em>read</em>
 * access to the event's entity — so a viewer never receives change- or presence-notifications for
 * entities their role can't read. Roles are captured up front because the fan-out runs off the request
 * thread (the event-publishing thread, or the {@link ClusterEventBridge} relay for peer-node events),
 * where {@code SecurityContextHolder} no longer holds the subscriber's authentication; see
 * {@link AccessService#canReceiveEvent(java.util.Set, String, String)}.
 *
 * <p><strong>Per-subscriber record scope.</strong> A stream also captures its viewer's full
 * {@link AccessSubject}. For an event about one catalog/document record (a change, a comment, a
 * presence update), a subscriber restricted by a record policy receives it only when that record is
 * inside its read scope — checked with one {@code SELECT _id … WHERE _id = :id AND <scope>} per
 * event and distinct scope (subscribers sharing a role and attribute values share the query). Soft
 * deletes keep the row, so a deletion is delivered exactly to the subscribers who could read the
 * record.
 */
public class EventPublisher {

    private static final Logger log = LoggerFactory.getLogger(EventPublisher.class);

    /**
     * How often to write a keepalive comment to each open stream. The browser, and any
     * proxy in between, will silently drop a connection that sits idle for long enough;
     * a ping well under the usual idle thresholds keeps the long-lived stream healthy and
     * lets us prune emitters whose socket has already gone away.
     */
    private static final long KEEPALIVE_SECONDS = 20;

    /**
     * An open stream plus the read-authorities its viewer held when it was opened, and the viewer's
     * notification-routing id ({@code userId}: their identity record id, or username for an unlinked
     * login). Roles gate the broadcast entity/presence events (#190); {@code userId} routes the
     * per-user {@code notification} events, which are addressed to exactly one recipient rather than
     * filtered by role.
     */
    private record Subscriber(
            SseEmitter emitter,
            Set<String> roles,
            String userId,
            String username,
            AccessSubject subject,
            boolean processAdmin
    ) {}

    private final List<Subscriber> subscribers = new CopyOnWriteArrayList<>();
    private final AccessService access;
    private final Supplier<SseEmitter> emitterFactory;
    private RecordScopeCompiler scopes;
    private RecordAccess recordAccess;
    private org.jdbi.v3.core.Jdbi jdbi;
    private MetadataRegistry registry;

    /**
     * Identifies this application-context incarnation. Regenerated whenever the context restarts (a
     * devtools reload, a redeploy) and carried on every {@code ready} ack, so a client that
     * reconnects after a dropped stream can tell "same server, transient blip" from "the server was
     * rebuilt under me". Because every layout/page/entity cache is a boot-time singleton, a changed
     * {@code bootId} always means the client's rendered state is stale.
     */
    private final String bootId = UUID.randomUUID().toString();

    /**
     * Whether this server runs for live development ({@code onno.web.dev-mode}; auto-on under
     * spring-boot-devtools). Echoed on the {@code ready} ack — the web client full-reloads on a
     * {@code bootId} change only when set, so a production redeploy never yanks the page out from
     * under a user mid-edit.
     */
    private final boolean devMode;
    /**
     * The page this server hands out ({@link SpaIndexHtml#version()}), on every {@code ready} ack: a tab
     * that reconnects after a deployment learns that its own page is from another build.
     */
    private volatile String shellVersion;

    void setShellVersion(String shellVersion) {
        this.shellVersion = shellVersion;
    }

    private final ScheduledExecutorService keepalive =
            Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "onno-ui-events-keepalive");
                t.setDaemon(true);
                return t;
            });

    public EventPublisher(AccessService access) {
        this(access, false);
    }

    public EventPublisher(AccessService access, boolean devMode) {
        this(access, devMode, () -> new SseEmitter(0L));
    }

    private final Clock clock;

    EventPublisher(AccessService access, boolean devMode, Clock clock) {
        this(access, devMode, () -> new SseEmitter(0L), clock);
    }

    EventPublisher(AccessService access, boolean devMode, Supplier<SseEmitter> emitterFactory) {
        this(access, devMode, emitterFactory, InfrastructureTime.SYSTEM_CLOCK);
    }

    private EventPublisher(AccessService access, boolean devMode, Supplier<SseEmitter> emitterFactory, Clock clock) {
        this.clock = clock;
        this.access = access;
        this.devMode = devMode;
        this.emitterFactory = emitterFactory;
        keepalive.scheduleWithFixedDelay(this::ping,
                KEEPALIVE_SECONDS, KEEPALIVE_SECONDS, TimeUnit.SECONDS);
    }

    /**
     * Enable per-record scope filtering of record events (set by the auto-configuration). Notification
     * links are gated by the same {@link RecordAccess#canReadRoute} rule as the REST feed.
     */
    public void setRecordScopes(RecordScopeCompiler scopes, org.jdbi.v3.core.Jdbi jdbi, MetadataRegistry registry) {
        this.scopes = scopes;
        this.jdbi = jdbi;
        this.registry = registry;
        this.recordAccess = scopes == null || jdbi == null ? null : new RecordAccess(scopes, access, jdbi, false);
    }

    /**
     * Open a stream for a viewer holding {@code roles} (capture them with
     * {@link AccessService#roles(java.security.Principal)} on the request thread). The role set is
     * snapshotted: every event is filtered against it for the life of the connection.
     */
    public SseEmitter subscribe(Set<String> roles) {
        return subscribe(roles, null);
    }

    /**
     * Open a stream for a viewer holding {@code roles} and identified for notification routing by
     * {@code userId} (their identity record id, or username for an unlinked login; may be {@code null}
     * for a guest, whose stream then receives no per-user notifications). Roles are snapshotted and
     * filter every broadcast event; {@code userId} routes {@code notification} events addressed to it.
     */
    public SseEmitter subscribe(Set<String> roles, String userId) {
        return subscribe(roles, userId, userId);
    }

    /**
     * Open a stream with separate identity-record and authentication usernames. Notifications route
     * by {@code userId}; process task assignments route by the principal {@code username}.
     */
    public SseEmitter subscribe(Set<String> roles, String userId, String username) {
        return subscribe(AccessSubject.user(username, roles == null ? Set.of() : roles), userId, username);
    }

    /**
     * Open a stream for {@code subject} (resolve it on the request thread). Its roles gate every
     * broadcast event and its record scope gates every event about one record.
     */
    public SseEmitter subscribe(AccessSubject subject, String userId, String username) {
        Objects.requireNonNull(subject, "subject");
        SseEmitter emitter = emitterFactory.get();
        boolean processAdmin = subject instanceof AccessSubject.User user
                && (user.grantedPermissions().contains(CorePermissions.ADMINISTER_PROCESSES)
                || (user.signedIn() && user.grantedPermissions().isEmpty()
                        && access.access(subject.roles()).granted(CorePermissions.ADMINISTER_PROCESSES)));
        Subscriber subscriber = new Subscriber(
                emitter, Set.copyOf(subject.roles()), userId, username, subject, processAdmin);
        subscribers.add(subscriber);
        emitter.onCompletion(() -> subscribers.remove(subscriber));
        emitter.onTimeout(() -> subscribers.remove(subscriber));
        emitter.onError(error -> subscribers.remove(subscriber));
        // The "ready" ack carries no entity data, so it is sent unconditionally to the new stream.
        // bootId/devMode let the client detect a server restart across reconnects (dev live-reload).
        Map<String, Object> ready = new LinkedHashMap<>();
        ready.put("type", "ready");
        ready.put("timestamp", InfrastructureTime.now(clock).toString());
        ready.put("bootId", bootId);
        ready.put("devMode", devMode);
        if (shellVersion != null) ready.put("shellVersion", shellVersion);
        send(subscriber, "ready", ready);
        return emitter;
    }

    /** Whether this publisher was wired for a live-development server. */
    public boolean isDevMode() {
        return devMode;
    }

    /**
     * Dev-mode live reload on demand: tells every connected browser to full-reload right now, without
     * waiting for a context restart. Complements the automatic {@code bootId} reload — use it when
     * something changed that no restart announces (static assets, a rebuilt widget bundle) or to
     * refresh immediately after a batch of edits. No-op outside dev mode, so nothing can yank a
     * production page out from under a user.
     */
    public void publishReload() {
        if (!devMode) {
            return;
        }
        Map<String, Object> payload = Map.of(
                "type", "reload",
                "devMode", true,
                "timestamp", InfrastructureTime.now(clock).toString());
        for (Subscriber subscriber : subscribers) {
            send(subscriber, "reload", payload);
        }
    }

    /**
     * Fans an {@link EntityChangedEvent} out to every open SSE stream whose viewer may read it.
     * Transactional writes notify only after commit, so a browser refetch can see the new data.
     * Non-transactional publishers still notify immediately; rolled-back writes never notify.
     */
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onEntityChanged(EntityChangedEvent event) {
        publish(event.changeType(), event.entityType(), event.entityName(), event.id(), event.naturalKey());
    }

    /** Route a committed process-task inbox invalidation only to affected users, roles, and admins. */
    @EventListener
    public void onProcessTasksChanged(ProcessTasksChangedEvent event) {
        publishProcessTasksChanged(
                event.instanceId().toString(), event.audienceUsers(), event.audienceRoles());
    }

    /**
     * Push a payload-free task inbox invalidation. Candidate assignments remain server-side; an
     * eligible browser learns only that its own authenticated {@code /api/tasks} view is stale.
     */
    public void publishProcessTasksChanged(
            String instanceId,
            Set<String> audienceUsers,
            Set<String> audienceRoles
    ) {
        Set<String> users = audienceUsers == null ? Set.of() : audienceUsers;
        Set<String> roles = audienceRoles == null ? Set.of() : audienceRoles;
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "tasks-changed");
        payload.put("entityType", "process-task");
        payload.put("id", instanceId);
        payload.put("timestamp", InfrastructureTime.now(clock).toString());

        for (Subscriber subscriber : subscribers) {
            if (canReceiveProcessTasks(subscriber.processAdmin(), subscriber.roles(), subscriber.userId(), users, roles)) {
                send(subscriber, "tasks-changed", payload);
            }
        }
    }

    static boolean canReceiveProcessTasks(
            boolean administrator,
            Set<String> subscriberRoles,
            String actorId,
            Set<String> audienceUsers,
            Set<String> audienceRoles
    ) {
        return administrator
                || (actorId != null && audienceUsers.contains(actorId))
                || audienceRoles.stream().anyMatch(subscriberRoles::contains);
    }

    public void publish(String type, String entityType, String entityName, Object id) {
        publish(type, entityType, entityName, id, null);
    }

    public void publish(String type, String entityType, String entityName, Object id, String naturalKey) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", type);
        payload.put("entityType", entityType);
        payload.put("entityName", entityName);
        payload.put("id", id == null ? null : id.toString());
        payload.put("naturalKey", naturalKey);
        payload.put("timestamp", InfrastructureTime.now(clock).toString());

        RecordGate gate = new RecordGate(recordTypeOf(entityType, entityName), id);
        for (Subscriber subscriber : subscribers) {
            if (access.canReceiveEvent(subscriber.roles(), entityType, entityName) && gate.admits(subscriber)) {
                send(subscriber, type, payload);
            }
        }
    }

    // ---------------------------------------------------------------- record-scope gating

    private record RecordType(Class<?> type, String table) {}

    /** The catalog/document an event is about, or {@code null} when it is not about one record. */
    private RecordType recordTypeOf(String entityType, String entityName) {
        if (registry == null || entityName == null || "*".equals(entityName)) return null;
        boolean catalog = "catalog".equals(entityType) || "comment".equals(entityType);
        boolean document = "document".equals(entityType) || "comment".equals(entityType);
        if (catalog) {
            CatalogDescriptor d = EntityNames.catalog(registry, entityName);
            if (d != null) return new RecordType(d.javaClass(), d.tableName());
        }
        if (document) {
            DocumentDescriptor d = EntityNames.document(registry, entityName);
            if (d != null) return new RecordType(d.javaClass(), d.tableName());
        }
        return null;
    }

    /**
     * Decides, per subscriber, whether one record-event may be delivered: unscoped subscribers always
     * pass; scoped ones pass only when the record is inside their read scope. The in-scope check runs
     * once per distinct compiled scope (equal clauses — same role and attribute values — share it).
     */
    private final class RecordGate {
        private final RecordType record;
        private final UUID id;
        private final Map<ScopeClause, Boolean> verdicts = new HashMap<>();

        RecordGate(RecordType record, Object id) {
            this.record = record;
            this.id = RecordRoute.uuidOrNull(id);
        }

        boolean admits(Subscriber subscriber) {
            if (scopes == null || record == null) return true;
            ScopeClause clause = scopes.clause(record.type(), subscriber.subject(), AccessMode.READ, record.table());
            if (clause.isAll()) return true;
            if (id == null) return false; // a scoped viewer never gets an unidentifiable record event
            return verdicts.computeIfAbsent(clause, c -> {
                try {
                    return jdbi.withHandle(h -> c.bind(h.createQuery(
                                    "SELECT COUNT(*) FROM " + record.table() + " WHERE _id = :_rid" + c.and()))
                            .bind("_rid", id)
                            .mapTo(Long.class).one()) > 0;
                } catch (RuntimeException e) {
                    log.debug("Record-scope check for SSE event failed; not delivering: {}", e.getMessage());
                    return false;
                }
            });
        }
    }

    /**
     * Whether a notification linking to {@code link} may reach {@code subscriber}: the REST feed's
     * {@link RecordAccess#canReadRoute} rule, so the live toast and the refetched feed always agree.
     */
    private boolean linkReadable(Subscriber subscriber, Object link) {
        if (recordAccess == null || link == null) return true;
        try {
            return recordAccess.canReadRoute(subscriber.subject(), link.toString());
        } catch (RuntimeException e) {
            log.debug("Record-scope check for a notification failed; not delivering: {}", e.getMessage());
            return false;
        }
    }

    /**
     * Fans the current viewer set of one record out as a {@code presence} event, to every open stream
     * whose viewer may read that record — record-level collaboration markers. Each viewer is a
     * {@code {userId, displayName}} map. Sent only when a record's viewer set changes (a join or a
     * leave), never on a bare heartbeat.
     *
     * <p>Its {@code entityType} is the distinct sentinel {@code "presence"}, <strong>not</strong> the
     * record's {@code catalog}/{@code document} kind — exactly as comment events use {@code "comment"} —
     * so the list/detail/dashboard surfaces, which refetch on a row change to their entity, never mistake
     * a presence ping for one. The record's route {@code kind} ({@code catalogs}/{@code documents}) and
     * {@code entityName} ride alongside so the ambient-presence store can map a viewed record to its nav
     * item and list rows; the marker surfaces match on {@code id} (globally unique). The read check uses
     * that {@code kind}/{@code entityName} (the {@code presence} sentinel is not a real entity type), so a
     * viewer is never told that someone is viewing a record in an entity they can't open (#190).
     */
    public void publishPresence(String kind, String entityName, String id, List<Map<String, String>> viewers) {
        String entityType = entityTypeForKind(kind);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "presence");
        payload.put("entityType", "presence");
        payload.put("kind", kind);
        payload.put("entityName", entityName);
        payload.put("id", id);
        payload.put("viewers", viewers);
        payload.put("timestamp", InfrastructureTime.now(clock).toString());

        RecordGate gate = new RecordGate(recordTypeOf(entityType, entityName), id);
        for (Subscriber subscriber : subscribers) {
            if (access.canReceiveEvent(subscriber.roles(), entityType, entityName) && gate.admits(subscriber)) {
                send(subscriber, "presence", payload);
            }
        }
    }

    /**
     * Pushes one {@code notification} event to every open stream owned by {@code recipientId} — the
     * per-user counterpart of the role-filtered {@link #publish} fan-out. A notification is addressed to
     * exactly one person (it was raised <em>for</em> them and already persisted), so delivery routes on
     * the subscriber's {@code userId} rather than an entity read check: the recipient may have several
     * streams open (tabs/devices) and all of them light up; nobody else's does.
     *
     * <p>Its {@code entityType} is the distinct sentinel {@code "notification"} — like {@code presence}
     * and {@code comment} — so the list/detail/dashboard surfaces never mistake it for a row change to
     * one of their entities. The {@code payload} is the wire shape the client's notification store
     * consumes ({@code id}, {@code type}, {@code title}, {@code link}, …); when its display fields are
     * absent (a peer-node event trimmed to fit the cluster payload cap) the client refetches the feed.
     */
    public void publishNotification(String recipientId, Map<String, Object> payload) {
        if (recipientId == null) {
            return;
        }
        Object link = payload.get("link");
        for (Subscriber subscriber : subscribers) {
            if (recipientId.equals(subscriber.userId()) && linkReadable(subscriber, link)) {
                send(subscriber, "notification", payload);
            }
        }
    }

    /** Map a presence route {@code kind} ("catalogs"/"documents"/"page") to the access-check entity type. */
    private static String entityTypeForKind(String kind) {
        return switch (kind == null ? "" : kind) {
            case "catalogs" -> "catalog";
            case "documents" -> "document";
            case "page" -> "page";
            default -> "";
        };
    }

    /**
     * Write a comment line ({@code : keepalive}) to every open stream. SSE comments carry
     * no event and the client parser ignores them, so this never surfaces as a UI event —
     * it just keeps the socket warm. A write that throws means the peer is gone, so we drop
     * the subscriber.
     */
    void ping() {
        for (Subscriber subscriber : subscribers) {
            try {
                subscriber.emitter().send(SseEmitter.event().comment("keepalive"));
            } catch (IOException | IllegalStateException e) {
                drop(subscriber, "keepalive", e);
            }
        }
    }

    private void send(Subscriber subscriber, String name, Object payload) {
        try {
            subscriber.emitter().send(SseEmitter.event().name(name).data(payload));
        } catch (IOException | IllegalStateException e) {
            drop(subscriber, "send", e);
        }
    }

    private void drop(Subscriber subscriber, String operation, Exception error) {
        subscribers.remove(subscriber);
        // An IOException already causes the servlet container to dispatch and complete the async
        // request; an IllegalStateException means the emitter is no longer usable. Completing either
        // again can race the container after AsyncListener.onError has returned.
        log.debug("Dropped dead SSE stream on {} ({} remaining): {}",
                operation, subscribers.size(), error.getMessage());
    }

    @PreDestroy
    void shutdown() {
        keepalive.shutdownNow();
    }
}
