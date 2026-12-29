package su.onno.service;

import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.access.FieldWriteAccess;
import su.onno.access.RoleGrants;
import su.onno.history.HistoryActor;
import su.onno.history.HistoryActors;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.model.CatalogObject;
import su.onno.model.HierarchicalCatalogObject;
import su.onno.repository.OptimisticLockException;
import su.onno.types.Ref;
import su.onno.validation.AttributeValidator;
import su.onno.validation.ValidationErrors;

import org.jdbi.v3.core.Jdbi;
import org.springframework.dao.OptimisticLockingFailureException;

import java.util.Map;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * Write-side commands for catalogs — create, update, delete, validate — shared by the REST API, MCP,
 * import, batch and actions, so read-only mode, {@link AccessService} write checks and record
 * policies are enforced in one place against the caller's {@link AccessSubject}: an existing record
 * must be inside the write scope (404 otherwise), the written record must still satisfy it (403,
 * rolled back), and every reference written must be readable (422). See {@link RecordWriteGuard}.
 *
 * <p>The record itself is written through {@link EntityStore}, the same Spring Data JDBC path as a
 * typed repository, so numbering, lifecycle hooks, validation, secrets, history and change events
 * behave identically however a record is written. This class only maps the request body onto the
 * typed entity and wraps the save in the caller's access checks. Trusted code writes through the
 * typed repositories, which are unscoped by design.</p>
 */
public class CatalogCommandService {

    private final Jdbi jdbi;
    private final WebProperties properties;
    private final CatalogQueryService query;
    private final AccessService access;
    private final EntityStore store;
    private final AttributeValidator attributeValidator = new AttributeValidator();
    private final EntityBodyMapper mapper;
    private final RecordWriteGuard guard;
    private final FieldWriteAccess fieldWrites;
    private final CatalogHierarchyValidator hierarchy;

    public CatalogCommandService(MetadataRegistry registry, Jdbi jdbi, WebProperties properties,
                                 CatalogQueryService query, AccessService access, EntityStore store) {
        this(registry, jdbi, properties, query, access, store, new FieldWriteAccess(registry, List.of(), RoleGrants.open()));
    }

    public CatalogCommandService(MetadataRegistry registry, Jdbi jdbi, WebProperties properties,
                                 CatalogQueryService query, AccessService access, EntityStore store,
                                 FieldWriteAccess fieldWrites) {
        this.jdbi = jdbi;
        this.properties = properties;
        this.query = query;
        this.access = access;
        this.store = store;
        this.mapper = new EntityBodyMapper(registry);
        this.guard = new RecordWriteGuard(registry, query.scopes(), access, jdbi);
        this.fieldWrites = fieldWrites;
        this.hierarchy = new CatalogHierarchyValidator(jdbi);
    }

    // Each command binds the caller as the history actor for its duration, so the write and anything
    // it triggers on this thread (lifecycle hooks saving other records) is attributed to them.

    public Map<String, Object> create(CatalogDescriptor desc, Map<String, Object> requestBody, AccessSubject subject) {
        return command(desc, subject, undo -> {
            if (undo == null) return createRecord(desc, requestBody, subject);
            return store.inTransaction(() -> {
                Map<String, Object> created = createRecord(desc, requestBody, subject);
                undo.created(undoable(desc, subject), created);
                return created;
            });
        });
    }

    public Map<String, Object> update(CatalogDescriptor desc, UUID id, Map<String, Object> requestBody,
                                       AccessSubject subject) {
        return command(desc, subject, undo -> {
            if (undo == null) return updateRecord(desc, id, requestBody, subject);
            requireUndoable(desc, id, UndoLog.Action.SAVE, subject);
            // Both states are read under the row lock, so another save is in neither or in both.
            return store.inTransaction(() -> {
                guard.lock(desc.tableName(), id);
                Map<String, Object> before = query.get(subject, desc, id);
                Map<String, Object> updated = updateRecord(desc, id, requestBody, subject);
                undo.updated(undoable(desc, subject), before, updated, EntityWriteAliases.catalog(desc, requestBody));
                return updated;
            });
        });
    }

    public void delete(CatalogDescriptor desc, UUID id, AccessSubject subject) {
        command(desc, subject, undo -> {
            if (undo == null) {
                deleteRecord(desc, id, subject);
                return null;
            }
            requireUndoable(desc, id, UndoLog.Action.DELETE, subject);
            return store.inTransaction(() -> {
                guard.lock(desc.tableName(), id);
                CatalogObject stored = load(desc, id);
                Integer version = stored.getVersion();
                boolean live = !stored.isDeletionMark();
                deleteRecord(desc, id, subject);
                if (live) undo.deleted(undoable(desc, subject), snapshot(desc, id, subject), version);
                return null;
            });
        });
    }

    /**
     * Takes back a delete. This is an ordinary save without the deletion mark, so hooks and rules apply,
     * among them that the parent folder is not deleted. An item that is not deleted stays as it is.
     */
    public Map<String, Object> restore(CatalogDescriptor desc, UUID id, AccessSubject subject) {
        return command(desc, subject, undo -> {
            if (undo == null) return restoreRecord(desc, id, subject);
            requireUndoable(desc, id, UndoLog.Action.RESTORE, subject);
            return store.inTransaction(() -> {
                guard.lock(desc.tableName(), id);
                CatalogObject stored = load(desc, id);
                Integer version = stored.getVersion();
                boolean deleted = stored.isDeletionMark();
                Map<String, Object> restored = restoreRecord(desc, id, subject);
                if (deleted) undo.restored(undoable(desc, subject), restored, version);
                return restored;
            });
        });
    }

    /** Runs one command as its caller, with the undo log to report to when the caller asked for one. */
    private <T> T command(CatalogDescriptor desc, AccessSubject subject, Function<UndoLog, T> work) {
        return HistoryActors.callAs(HistoryActor.of(subject), () -> UndoLog.command(subject, undo -> {
            if (undo == null || access.canRead(subject, desc)) return work.apply(undo);
            // Undo steps hold the record's values, which this caller may change but not read.
            T result = work.apply(null);
            undo.cannotUndo();
            return result;
        }));
    }

    /** The record as the caller sees it, or null when the change took it out of their sight. */
    private Map<String, Object> snapshot(CatalogDescriptor desc, UUID id, AccessSubject subject) {
        try {
            return query.get(subject, desc, id);
        } catch (ServiceException hidden) {
            return null;
        }
    }

    /** What an undo step needs before anything about the record is looked at. */
    void requireUndoable(CatalogDescriptor desc, UUID id, UndoLog.Action action, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
    }

    /** Undo steps are compared with the record, so whoever sends them must be allowed to read it. */
    void requireReadable(CatalogDescriptor desc, UUID id, AccessSubject subject) {
        access.requireRead(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.READ);
    }

    /** Locks the record's row for the surrounding transaction, or refuses when it is taken. */
    void lockNow(CatalogDescriptor desc, UUID id) {
        guard.lockNow(desc.tableName(), id);
    }

    private UndoLog.Entity undoable(CatalogDescriptor desc, AccessSubject subject) {
        return UndoLog.Entity.of(desc, lockedFields(desc, subject));
    }

    private Map<String, Object> createRecord(CatalogDescriptor desc, Map<String, Object> requestBody, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        Map<String, Object> body = EntityWriteAliases.catalog(desc, requestBody);
        Set<String> locked = lockedFields(desc, subject);
        body.keySet().removeAll(locked);
        guard.applyDefaults(desc.javaClass(), body, subject);
        requireReadableRefs(desc, body, subject, locked);

        ValidationErrors errors = new ValidationErrors();
        attributeValidator.validate(body, EntityBodyMapper.writable(desc.attributes(), "", locked), errors);
        TabularSectionWriteSupport.validate(desc.tabularSections(), body, errors, locked, true);
        CatalogObject entity = (CatalogObject) EntityBodyMapper.instantiate(desc.javaClass());
        entity.setId(UUID.randomUUID());
        entity.setCode(EntityWriteSupport.initialIdentifier(body.get("code"), desc.autoNumber()));
        entity.setDescription(asString(body.getOrDefault("description", "")));
        applyHierarchy(entity, body, errors, false);
        mapBody(desc, entity, body, true, errors, locked);

        UUID id = save(desc, entity, subject);
        return query.get(subject, desc, id);
    }

    private Map<String, Object> updateRecord(CatalogDescriptor desc, UUID id, Map<String, Object> requestBody,
                                             AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        Map<String, Object> body = EntityWriteAliases.catalog(desc, requestBody);
        Set<String> locked = lockedFields(desc, subject);
        var writable = EntityBodyMapper.writable(desc.attributes(), "", locked);
        guard.preserveRestrictedRefs(desc.tableName(), desc.attributes(), id, body, subject,
                desc.hierarchical() ? desc.javaClass() : null);
        requireReadableRefs(desc, body, subject, locked);
        if (!changesAnything(desc, body)) {
            return query.get(subject, desc, id);
        }

        ValidationErrors errors = new ValidationErrors();
        attributeValidator.validatePartial(body, writable, errors);
        TabularSectionWriteSupport.validate(desc.tabularSections(), body, errors, locked, false);
        CatalogObject entity = load(desc, id);
        if (body.containsKey("code")) entity.setCode(asString(body.get("code")));
        if (body.containsKey("description")) entity.setDescription(asString(body.get("description")));
        applyHierarchy(entity, body, errors, false);
        Object expectedVersion = body.containsKey("version") ? body.get("version") : body.get("_version");
        if (expectedVersion != null && !Objects.equals(entity.getVersion(), parseInt(expectedVersion))) {
            throw new OptimisticLockException("Catalog item was changed by another transaction: " + id);
        }
        mapBody(desc, entity, body, false, errors, locked);

        try {
            save(desc, entity, subject);
        } catch (OptimisticLockingFailureException stale) {
            throw new OptimisticLockException("Catalog item was changed by another transaction: " + id, stale);
        }
        return query.get(subject, desc, id);
    }

    /**
     * Dry-run the write lifecycle against a form's current values and report every failure without
     * persisting anything — the backend of the form's live (as-you-type) validation. Runs the same
     * checks as {@link #create}/{@link #update}: declarative attribute constraints, then the typed
     * entity's {@code onFilling}/{@code beforeWrite} hooks and {@link su.onno.rules.HasBusinessRules} rules,
     * so a conflict check written in Java surfaces while the user is still on the field. No code is
     * consumed from the numbering sequence and no events fire. Always returns 200 — the outcome is
     * the {@code {valid, fieldErrors, formErrors}} payload.
     */
    public Map<String, Object> validate(CatalogDescriptor desc, UUID id, Map<String, Object> requestBody,
                                        AccessSubject subject) {
        ValidationErrors errors = new ValidationErrors();
        validateBody(desc, id, requestBody, subject, errors, false);
        return EntityWriteSupport.validationReport(errors);
    }

    /** CSV validation. Throws on failure and returns false if hooks need a code generated on save. */
    public boolean validateForImport(CatalogDescriptor desc, UUID id, Map<String, Object> requestBody,
                                     AccessSubject subject) {
        properties.requireWritable();
        return validateBody(desc, id, requestBody, subject, new ValidationErrors(), true);
    }

    private boolean validateBody(CatalogDescriptor desc, UUID id, Map<String, Object> requestBody,
                                 AccessSubject subject, ValidationErrors errors, boolean strict) {
        access.requireWrite(subject, desc);
        if (id != null) guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        Map<String, Object> body = EntityWriteAliases.catalog(desc, requestBody);
        Set<String> locked = lockedFields(desc, subject);
        var writable = EntityBodyMapper.writable(desc.attributes(), "", locked);
        if (id == null) {
            body.keySet().removeAll(locked);
            guard.applyDefaults(desc.javaClass(), body, subject);
        }

        boolean isNew = id == null;
        if (isNew) {
            attributeValidator.validate(body, writable, errors);
        } else {
            attributeValidator.validatePartial(body, writable, errors);
        }
        CatalogObject entity = isNew ? (CatalogObject) EntityBodyMapper.instantiate(desc.javaClass()) : load(desc, id);
        if (isNew) {
            entity.setId(UUID.randomUUID());
            entity.setCode(strict ? EntityWriteSupport.initialIdentifier(body.get("code"), desc.autoNumber())
                    : asString(body.getOrDefault("code", "")));
            entity.setDescription(asString(body.getOrDefault("description", "")));
        } else {
            if (body.containsKey("code")) entity.setCode(asString(body.get("code")));
            if (body.containsKey("description")) entity.setDescription(asString(body.get("description")));
        }
        applyHierarchy(entity, body, errors, true);
        TabularSectionWriteSupport.validate(desc.tabularSections(), body, errors, locked, isNew);
        mapper.applyBody(entity, desc.attributes(), body, errors, isNew ? Set.of() : locked);
        mapper.applySections(entity, desc.tabularSections(), body, errors, locked, isNew);
        if (strict) {
            validateParent(desc, entity, body, subject, errors);
            return mapper.validateForImport(entity, desc.attributes(), desc.tabularSections(), isNew, errors,
                    () -> EntityWriteSupport.numberingPending(isNew, desc.autoNumber(), entity.getCode()));
        }
        mapper.dryRun(entity, desc.tabularSections(), isNew, errors,
                () -> EntityWriteSupport.numberingPending(isNew, desc.autoNumber(), entity.getCode()));
        validateParent(desc, entity, body, subject, errors);
        return errors.isEmpty();
    }

    private void validateParent(CatalogDescriptor desc, CatalogObject entity, Map<String, Object> body,
                                AccessSubject subject, ValidationErrors errors) {
        UUID parent = entity instanceof HierarchicalCatalogObject<?> node && node.getParent() != null
                ? node.getParent().id() : null;
        if (desc.hierarchical() && body.containsKey("parent") && parent != null
                && query.scopes().isScoped(desc.javaClass(), subject, AccessMode.READ)
                && !query.inScope(subject, desc, parent, AccessMode.READ)) {
            errors.field("parent", "Unknown or inaccessible reference for parent");
        } else {
            hierarchy.collect(desc, entity, errors);
        }
    }

    /**
     * Whether {@code subject} may change existing record {@code id} — inside its record-policy
     * write scope (entity-level write access is checked by the write itself). Import uses this to
     * turn an upsert onto someone else's record into a row error instead of an overwrite.
     */
    public boolean isWritable(CatalogDescriptor desc, UUID id, AccessSubject subject) {
        return query.inScope(subject, desc, id, AccessMode.WRITE);
    }

    private void deleteRecord(CatalogDescriptor desc, UUID id, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        // The same soft delete as a repository delete (EntityDeleteService): the domain's
        // BeforeDeleteHandler may veto it (a ValidationException maps to the standard 4xx), then the
        // deletion mark is saved without beforeWrite or validation.
        try {
            CatalogObject stored = load(desc, id);
            store.delete(stored);
        } catch (OptimisticLockingFailureException stale) {
            throw new OptimisticLockException("Catalog item was changed by another transaction: " + id, stale);
        }
    }

    private Map<String, Object> restoreRecord(CatalogDescriptor desc, UUID id, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        CatalogObject entity = load(desc, id);
        if (entity.isDeletionMark()) {
            entity.setDeletionMark(false);
            try {
                save(desc, entity, subject);
            } catch (OptimisticLockingFailureException stale) {
                throw new OptimisticLockException("Catalog item was changed by another transaction: " + id, stale);
            }
        }
        return query.get(subject, desc, id);
    }

    /**
     * Map the body onto the entity. Validation failures found so far are reported together with the
     * entity's business rules, as one response; the save itself re-runs hooks and validation.
     */
    private void mapBody(CatalogDescriptor desc, CatalogObject entity, Map<String, Object> body,
                         boolean isNew, ValidationErrors errors, Set<String> locked) {
        mapper.applyBody(entity, desc.attributes(), body, errors, isNew ? Set.of() : locked);
        mapper.applySections(entity, desc.tabularSections(), body, errors, locked, isNew);
        if (!errors.isEmpty()) {
            mapper.dryRun(entity, desc.tabularSections(), isNew, errors,
                    () -> EntityWriteSupport.numberingPending(isNew, desc.autoNumber(), entity.getCode()));
            errors.throwIfAny();
        }
    }

    /** Save inside one transaction with the post-write record-scope check, so a violation rolls back. */
    private UUID save(CatalogDescriptor desc, CatalogObject entity, AccessSubject subject) {
        return store.inTransaction(() -> {
            CatalogObject saved = store.save(entity);
            jdbi.useHandle(h -> guard.requirePostImage(h, desc.javaClass(), desc.tableName(), saved.getId(), subject));
            return saved.getId();
        });
    }

    private CatalogObject load(CatalogDescriptor desc, UUID id) {
        CatalogObject entity = (CatalogObject) store.find(desc.javaClass(), id);
        if (entity == null) {
            throw new ServiceException(ServiceException.Status.NOT_FOUND);
        }
        return entity;
    }

    @SuppressWarnings({"rawtypes", "unchecked"}) // Dynamic REST mapping uses the concrete entity's runtime type.
    private static void applyHierarchy(CatalogObject entity, Map<String, Object> body,
                                       ValidationErrors errors, boolean preview) {
        if (!(entity instanceof HierarchicalCatalogObject node)) {
            if (body.containsKey("parent")) errors.field("parent", "Catalog is not hierarchical");
            if (body.containsKey("folder")) errors.field("folder", "Catalog is not hierarchical");
            return;
        }
        if (body.containsKey("folder")) node.setFolder(Boolean.TRUE.equals(body.get("folder")));
        if (body.containsKey("parent")) {
            UUID parent = preview ? previewParent(body.get("parent"), errors) : parseUuid(body.get("parent"));
            node.setParent(parent == null ? null : Ref.of(entity.getClass(), parent));
        }
    }

    private static boolean changesAnything(CatalogDescriptor desc, Map<String, Object> body) {
        return body.containsKey("code") || body.containsKey("description") || body.containsKey("folder")
                || body.containsKey("parent")
                || desc.attributes().stream().anyMatch(a -> body.containsKey(a.fieldName()))
                || desc.tabularSections().stream().anyMatch(ts -> body.containsKey(ts.name()));
    }

    /** Header refs, line refs and a hierarchical parent must all be readable by the subject. */
    private void requireReadableRefs(CatalogDescriptor desc, Map<String, Object> body, AccessSubject subject,
                                     Set<String> locked) {
        guard.requireReadableRefs(EntityBodyMapper.writable(desc.attributes(), "", locked), body, subject);
        TabularSectionWriteSupport.requireReadableRefs(desc.tabularSections(), body, guard, subject, locked);
        requireReadableParent(desc, body, subject);
    }

    /** Fields protected from this caller, including qualified paths for tabular columns. */
    public Set<String> lockedFields(CatalogDescriptor desc, AccessSubject subject) {
        return fieldWrites.lockedFields(desc.javaClass(), desc.attributes(), desc.tabularSections(), subject);
    }

    /** A record-scoped subject may only file a record under a parent it can read. */
    private void requireReadableParent(CatalogDescriptor desc, Map<String, Object> body, AccessSubject subject) {
        if (!desc.hierarchical() || !body.containsKey("parent")) return;
        UUID parent = parseUuid(body.get("parent"));
        if (parent != null && query.scopes().isScoped(desc.javaClass(), subject, AccessMode.READ)
                && !query.inScope(subject, desc, parent, AccessMode.READ)) {
            throw new ServiceException(ServiceException.Status.UNPROCESSABLE_ENTITY,
                    "Unknown or inaccessible reference for parent");
        }
    }

    private static String asString(Object value) {
        return value == null ? null : value.toString();
    }

    private static UUID parseUuid(Object value) {
        if (value == null || "".equals(value)) return null;
        try {
            return value instanceof UUID uuid ? uuid : UUID.fromString(value.toString());
        } catch (IllegalArgumentException malformed) {
            throw new su.onno.validation.ValidationException("Parent must be a valid UUID", "parent");
        }
    }

    private static UUID previewParent(Object value, ValidationErrors errors) {
        try {
            return parseUuid(value);
        } catch (su.onno.validation.ValidationException malformed) {
            errors.field("parent", malformed.getMessage());
            return null;
        }
    }

    private static int parseInt(Object value) {
        return value instanceof Number n ? n.intValue() : Integer.parseInt(value.toString());
    }
}
