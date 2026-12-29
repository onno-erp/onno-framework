package su.onno.service;

import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.access.FieldWriteAccess;
import su.onno.access.RoleGrants;
import su.onno.error.DocumentStateException;
import su.onno.history.HistoryActor;
import su.onno.history.HistoryActors;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.model.DocumentObject;
import su.onno.period.PeriodCloseService;
import su.onno.period.PeriodOperation;
import su.onno.posting.PostingPreview;
import su.onno.posting.PostingService;
import su.onno.repository.OptimisticLockException;
import su.onno.spring.PostedDocumentDeletionException;
import su.onno.validation.AttributeValidator;
import su.onno.validation.ValidationErrors;

import org.jdbi.v3.core.Jdbi;
import org.springframework.dao.OptimisticLockingFailureException;

import su.onno.types.InfrastructureTime;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;

/**
 * Write-side commands for documents — create, update, delete, post, unpost, validate — shared by the
 * REST API, MCP, import and actions, so access control and read-only checks are enforced in one
 * place.
 *
 * <p>Every mutating method enforces {@code requireWritable()} (global read-only mode),
 * {@link AccessService#requireWrite} (posting and unposting additionally the document's
 * post / unpost grant in {@code RoleGrants}) and the record policies against the caller's
 * {@link AccessSubject}: an existing document must be inside the write scope (404 otherwise), the
 * written document must still satisfy it (403, rolled back), and every reference written — header
 * or line — must be readable (422). Tabular sections inherit the document's scope. See
 * {@link RecordWriteGuard}.
 *
 * <p>The document is written and loaded through {@link EntityStore}, the same Spring Data JDBC path as
 * a typed repository, so numbering, lifecycle hooks, validation, secrets, period close, history and
 * change events behave identically however a document is written. Trusted code writes through the
 * typed repositories, which are unscoped by design.</p>
 */
public class DocumentCommandService {

    private final Jdbi jdbi;
    private final WebProperties properties;
    private final PostingService postingService;
    private final DocumentQueryService query;
    private final AccessService access;
    private final EntityStore store;
    private final AttributeValidator attributeValidator = new AttributeValidator();
    private final EntityBodyMapper mapper;
    private final RecordWriteGuard guard;
    private final Clock clock;
    private final FieldWriteAccess fieldWrites;
    private PeriodCloseService periodClose;

    public DocumentCommandService(MetadataRegistry registry, Jdbi jdbi, WebProperties properties,
                                  PostingService postingService, DocumentQueryService query,
                                  AccessService access, EntityStore store) {
        this(registry, jdbi, properties, postingService, query, access, store,
                new FieldWriteAccess(registry, List.of(), RoleGrants.open()));
    }

    public DocumentCommandService(MetadataRegistry registry, Jdbi jdbi, WebProperties properties,
                                  PostingService postingService, DocumentQueryService query,
                                  AccessService access, EntityStore store, FieldWriteAccess fieldWrites) {
        this(registry, jdbi, properties, postingService, query, access, store, fieldWrites,
                InfrastructureTime.SYSTEM_CLOCK);
    }

    DocumentCommandService(MetadataRegistry registry, Jdbi jdbi, WebProperties properties,
                           PostingService postingService, DocumentQueryService query,
                           AccessService access, EntityStore store, FieldWriteAccess fieldWrites, Clock clock) {
        this.clock = clock;
        this.jdbi = jdbi;
        this.properties = properties;
        this.postingService = postingService;
        this.query = query;
        this.access = access;
        this.store = store;
        this.mapper = new EntityBodyMapper(registry);
        this.guard = new RecordWriteGuard(registry, query.scopes(), access, jdbi);
        this.fieldWrites = fieldWrites;
    }

    /**
     * Checks a delete against period close before the delete hook runs. Create and update are
     * checked by the save itself (the store's before-convert callback).
     */
    public void setPeriodCloseService(PeriodCloseService periodClose) {
        this.periodClose = periodClose;
    }

    // Each command binds the caller as the history actor for its duration, so the write, the
    // post/unpost events and anything a lifecycle hook saves on this thread is attributed to them.

    public Map<String, Object> create(DocumentDescriptor desc, Map<String, Object> requestBody, AccessSubject subject) {
        return command(desc, subject, undo -> {
            if (undo == null) return createRecord(desc, requestBody, subject);
            return store.inTransaction(() -> {
                Map<String, Object> created = createRecord(desc, requestBody, subject);
                undo.created(undoable(desc, subject), created);
                return created;
            });
        });
    }

    public Map<String, Object> update(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                                       AccessSubject subject) {
        return command(desc, subject, undo -> {
            if (undo == null) return updateRecord(desc, id, requestBody, subject);
            requireUndoable(desc, id, subject);
            // Both states are read under the row lock, so another save is in neither or in both.
            return store.inTransaction(() -> {
                guard.lock(desc.tableName(), id);
                Map<String, Object> before = snapshot(desc, id, subject);
                Map<String, Object> updated = updateRecord(desc, id, requestBody, subject);
                // The caller may write a record they do not see: there is no old state to give back to them.
                if (before == null) undo.cannotUndo();
                else undo.updated(undoable(desc, subject), before, updated, EntityWriteAliases.document(desc, requestBody));
                return updated;
            });
        });
    }

    /**
     * {@link #update} and {@link #post} of an already posted document as one operation: when the new
     * content cannot be posted, neither the document nor its movements change. A document that is not
     * posted is a conflict (409). Like any posting it has no undo.
     */
    public Map<String, Object> updateAndRepost(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                                               AccessSubject subject) {
        return updateAndRepost(desc, id, requestBody, subject, UnaryOperator.identity());
    }

    /** @param around wraps the write, to store more in its transaction (see {@link RelationWriteService#write}) */
    public Map<String, Object> updateAndRepost(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                                               AccessSubject subject,
                                               UnaryOperator<Supplier<Map<String, Object>>> around) {
        // The repost opens its own transaction and refuses to run inside another: none may be open here.
        command(desc, subject, undo -> {
            access.requirePost(subject, desc);
            changeRecord(desc, id, requestBody, subject, (doc, save) -> {
                if (!doc.isPosted()) {
                    throw new DocumentStateException("Document " + id + " is not posted");
                }
                Supplier<Map<String, Object>> write = around.apply(() -> {
                    save.run();
                    return query.get(subject, desc, id);
                });
                postingService.repost(doc, write::get);
            }, true);
            if (undo != null) undo.posting("posted", undoable(desc, subject), committed(desc, id, subject));
            return null;
        });
        return answer(desc, id, subject);
    }

    // Posting has no undo: neither the document's version nor its values show whose movements are in the registers.

    public Map<String, Object> post(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        command(desc, subject, undo -> {
            postRecord(desc, id, subject);
            if (undo != null) undo.posting("posted", undoable(desc, subject), committed(desc, id, subject));
            return null;
        });
        return answer(desc, id, subject);
    }

    public Map<String, Object> unpost(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        command(desc, subject, undo -> {
            unpostRecord(desc, id, subject);
            if (undo != null) undo.posting("unposted", undoable(desc, subject), committed(desc, id, subject));
            return null;
        });
        return answer(desc, id, subject);
    }

    /**
     * The record a posting answers with. When undo is recorded, a record that a listener took out of the
     * caller's sight is an empty answer, not a failure: the posting is committed, and the client has to
     * learn that it cannot be taken back.
     */
    private Map<String, Object> answer(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        if (UndoLog.current() == null) return query.get(subject, desc, id);
        Map<String, Object> stored = committed(desc, id, subject);
        return stored == null ? Map.of() : stored;
    }

    public void delete(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        command(desc, subject, undo -> {
            if (undo == null) {
                deleteRecord(desc, id, subject);
                return null;
            }
            requireUndoable(desc, id, subject);
            return store.inTransaction(() -> {
                guard.lock(desc.tableName(), id);
                boolean live = !load(desc, id).isDeletionMark();
                deleteRecord(desc, id, subject);
                if (live) undo.deleted(undoable(desc, subject), snapshot(desc, id, subject));
                return null;
            });
        });
    }

    /**
     * Takes back a delete. This is an ordinary save without the deletion mark, so hooks, rules and
     * period close apply. A document that is not deleted stays as it is.
     */
    public Map<String, Object> restore(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        return command(desc, subject, undo -> {
            if (undo == null) return restoreRecord(desc, id, subject);
            requireUndoable(desc, id, subject);
            return store.inTransaction(() -> {
                guard.lock(desc.tableName(), id);
                boolean deleted = load(desc, id).isDeletionMark();
                Map<String, Object> restored = restoreRecord(desc, id, subject);
                if (deleted) undo.restored(undoable(desc, subject), restored);
                return restored;
            });
        });
    }

    /** Runs one command as its caller, with the undo log to report to when the caller asked for one. */
    private <T> T command(DocumentDescriptor desc, AccessSubject subject, Function<UndoLog, T> work) {
        return HistoryActors.callAs(HistoryActor.of(subject), () -> UndoLog.command(subject, undo -> {
            if (undo == null || access.canRead(subject, desc)) return work.apply(undo);
            // Undo steps hold the record's values, which this caller may change but not read.
            T result = work.apply(null);
            undo.cannotUndo();
            return result;
        }));
    }

    /** The record as the caller sees it, or null when they do not. */
    private Map<String, Object> snapshot(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        try {
            return query.get(subject, desc, id);
        } catch (ServiceException hidden) {
            return null;
        }
    }

    /** What an undo step needs before anything about the record is looked at. */
    void requireUndoable(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
    }

    /** Undo steps are compared with the record, so whoever sends them must be allowed to read it. */
    void requireReadable(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        access.requireRead(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.READ);
    }

    /** Locks the record's row for the surrounding transaction, or refuses when it is taken. */
    void lockNow(DocumentDescriptor desc, UUID id) {
        guard.lockNow(desc.tableName(), id);
    }

    private UndoLog.Entity undoable(DocumentDescriptor desc, AccessSubject subject) {
        return UndoLog.Entity.of(desc, lockedFields(desc, subject));
    }

    private Map<String, Object> createRecord(DocumentDescriptor desc, Map<String, Object> requestBody, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        Map<String, Object> body = EntityWriteAliases.document(desc, requestBody);
        Set<String> locked = lockedFields(desc, subject);
        body.keySet().removeAll(locked);
        guard.applyDefaults(desc.javaClass(), body, subject);
        requireReadableRefs(desc, body, subject, locked);

        ValidationErrors errors = new ValidationErrors();
        Object date = body.get("date");
        LocalDateTime parsedDate = date == null ? LocalDateTime.ofInstant(clock.instant(), ZoneId.systemDefault()) : parseWriteDate(date, errors);
        attributeValidator.validate(body, EntityBodyMapper.writable(desc.attributes(), "", locked), errors);
        DocumentObject doc = (DocumentObject) EntityBodyMapper.instantiate(desc.javaClass());
        doc.setId(UUID.randomUUID());
        doc.setNumber(EntityWriteSupport.initialIdentifier(body.get("number"), desc.autoNumber()));
        if (parsedDate != null) doc.setDate(parsedDate);
        mapBody(desc, doc, body, true, errors, locked);

        UUID id = save(desc, doc, subject);
        return query.get(subject, desc, id);
    }

    private Map<String, Object> updateRecord(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                                             AccessSubject subject) {
        changeRecord(desc, id, requestBody, subject, (doc, save) -> save.run(), false);
        return query.get(subject, desc, id);
    }

    /** @param evenUnchanged whether {@code write} also runs for a body that sets nothing */
    private void changeRecord(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                              AccessSubject subject, BiConsumer<DocumentObject, Runnable> write,
                              boolean evenUnchanged) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        Map<String, Object> body = EntityWriteAliases.document(desc, requestBody);
        Set<String> locked = lockedFields(desc, subject);
        var writable = EntityBodyMapper.writable(desc.attributes(), "", locked);
        guard.preserveRestrictedRefs(desc.tableName(), desc.attributes(), id, body, subject, null);
        requireReadableRefs(desc, body, subject, locked);
        if (!evenUnchanged && !changesAnything(desc, body)) return;

        ValidationErrors errors = new ValidationErrors();
        LocalDateTime parsedDate = body.containsKey("date") ? parseWriteDate(body.get("date"), errors) : null;
        attributeValidator.validatePartial(body, writable, errors);
        DocumentObject doc = load(desc, id);
        if (body.containsKey("number")) doc.setNumber(asString(body.get("number")));
        if (parsedDate != null) doc.setDate(parsedDate);
        Object expectedVersion = body.containsKey("version") ? body.get("version") : body.get("_version");
        if (expectedVersion != null && !Objects.equals(doc.getVersion(), parseInt(expectedVersion))) {
            throw new OptimisticLockException("Document was changed by another transaction: " + id);
        }
        mapBody(desc, doc, body, false, errors, locked);

        try {
            write.accept(doc, () -> save(desc, doc, subject));
        } catch (OptimisticLockingFailureException stale) {
            throw new OptimisticLockException("Document was changed by another transaction: " + id, stale);
        }
    }

    /**
     * Dry-run the write lifecycle against a form's current values and report every failure without
     * persisting anything — the backend of the form's live (as-you-type) validation. Runs the same
     * checks as {@link #create}/{@link #update}: declarative attribute constraints, then the typed
     * document's {@code onFilling}/{@code beforeWrite} hooks and {@link su.onno.rules.HasBusinessRules}
     * rules on the merged state (tabular rows included), so a conflict check written in Java
     * surfaces while the user is still on the field. No number is consumed from the sequence and no
     * events fire. Always returns 200 — the outcome is the {@code {valid, fieldErrors, formErrors}}
     * payload.
     */
    public Map<String, Object> validate(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                                        AccessSubject subject) {
        ValidationErrors errors = new ValidationErrors();
        validateBody(desc, id, requestBody, subject, errors, false);
        return EntityWriteSupport.validationReport(errors);
    }

    /** CSV validation. Throws on failure and returns false if hooks need a number generated on save. */
    public boolean validateForImport(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                                     AccessSubject subject) {
        properties.requireWritable();
        return validateBody(desc, id, requestBody, subject, new ValidationErrors(), true);
    }

    private boolean validateBody(DocumentDescriptor desc, UUID id, Map<String, Object> requestBody,
                                 AccessSubject subject, ValidationErrors errors, boolean strict) {
        access.requireWrite(subject, desc);
        if (id != null) guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        Map<String, Object> body = EntityWriteAliases.document(desc, requestBody);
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
        DocumentObject doc = isNew ? (DocumentObject) EntityBodyMapper.instantiate(desc.javaClass()) : load(desc, id);
        Object date = body.get("date");
        // A half-edited form can carry a blank date. Import validates the same dates as a real write.
        boolean validateDate = strict ? (isNew ? date != null : body.containsKey("date")) : date != null && !"".equals(date);
        if (validateDate) {
            LocalDateTime parsedDate = parseWriteDate(date, errors);
            if (parsedDate != null) doc.setDate(parsedDate);
        }
        if (isNew) {
            doc.setId(UUID.randomUUID());
            doc.setNumber(strict ? EntityWriteSupport.initialIdentifier(body.get("number"), desc.autoNumber())
                    : asString(body.getOrDefault("number", "")));
            if (doc.getDate() == null) doc.setDate(LocalDateTime.ofInstant(clock.instant(), ZoneId.systemDefault()));
        } else if (body.containsKey("number")) {
            doc.setNumber(asString(body.get("number")));
        }
        mapper.applyBody(doc, desc.attributes(), body, errors, isNew ? Set.of() : locked);
        mapper.applySections(doc, desc.tabularSections(), body, errors, locked, isNew);
        if (strict) {
            return mapper.validateForImport(doc, desc.attributes(), desc.tabularSections(), isNew, errors,
                    () -> EntityWriteSupport.numberingPending(isNew, desc.autoNumber(), doc.getNumber()));
        }
        mapper.dryRun(doc, desc.tabularSections(), isNew, errors,
                () -> EntityWriteSupport.numberingPending(isNew, desc.autoNumber(), doc.getNumber()));
        return errors.isEmpty();
    }

    private void postRecord(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        properties.requireWritable();
        access.requirePost(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        DocumentObject doc = loadLive(desc, id);
        if (doc.isPosted()) {
            postingService.repost(doc);
        } else {
            postingService.post(doc);
        }
    }

    /** The record after its posting was committed. Null when the caller no longer sees it. */
    private Map<String, Object> committed(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        try {
            return query.get(subject, desc, id);
        } catch (RuntimeException unreadable) {
            return null;
        }
    }

    public PostingPreview postingPreview(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        access.requireRead(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.READ);
        return postingService.preview(loadLive(desc, id));
    }

    private void unpostRecord(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        properties.requireWritable();
        access.requireUnpost(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        postingService.unpost(loadLive(desc, id));
    }

    /**
     * Whether {@code subject} may change existing record {@code id} — inside its record-policy
     * write scope (entity-level write access is checked by the write itself). Import uses this to
     * turn an upsert onto someone else's record into a row error instead of an overwrite.
     */
    public boolean isWritable(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        return query.inScope(subject, desc, id, AccessMode.WRITE);
    }

    private void deleteRecord(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);

        DocumentObject stored = loadLive(desc, id);
        // A posted document must be unposted explicitly (its own right and BeforeUnpostHandler);
        // deleting never unposts it implicitly.
        if (stored.isPosted()) {
            throw new ServiceException(ServiceException.Status.CONFLICT, "Unpost the document before deleting it");
        }
        // Checked before the delete hook runs so a closed period changes nothing; the save re-checks it.
        if (periodClose != null) {
            periodClose.requireDocumentOpen(desc, id, stored.getDate(), periodClose.organizationOf(stored),
                    PeriodOperation.DELETE);
        }
        // The same soft delete as a repository delete (EntityDeleteService): the domain's
        // BeforeDeleteHandler may veto it, then the deletion mark is saved without beforeWrite or
        // validation. A post that lands meanwhile is caught under a row lock.
        try {
            store.delete(stored);
        } catch (PostedDocumentDeletionException posted) {
            throw new ServiceException(ServiceException.Status.CONFLICT, "Unpost the document before deleting it");
        } catch (OptimisticLockingFailureException stale) {
            throw new OptimisticLockException("Document was changed by another transaction: " + id, stale);
        }
    }

    private Map<String, Object> restoreRecord(DocumentDescriptor desc, UUID id, AccessSubject subject) {
        properties.requireWritable();
        access.requireWrite(subject, desc);
        guard.requireInScope(desc.javaClass(), desc.tableName(), id, subject, AccessMode.WRITE);
        DocumentObject doc = load(desc, id);
        if (doc.isDeletionMark()) {
            doc.setDeletionMark(false);
            try {
                save(desc, doc, subject);
            } catch (OptimisticLockingFailureException stale) {
                throw new OptimisticLockException("Document was changed by another transaction: " + id, stale);
            }
        }
        return query.get(subject, desc, id);
    }

    /**
     * Map the body onto the document. Validation failures found so far are reported together with
     * the document's business rules, as one response; the save itself re-runs hooks and validation.
     */
    private void mapBody(DocumentDescriptor desc, DocumentObject doc, Map<String, Object> body,
                         boolean isNew, ValidationErrors errors, Set<String> locked) {
        mapper.applyBody(doc, desc.attributes(), body, errors, isNew ? Set.of() : locked);
        mapper.applySections(doc, desc.tabularSections(), body, errors, locked, isNew);
        if (!errors.isEmpty()) {
            mapper.dryRun(doc, desc.tabularSections(), isNew, errors,
                    () -> EntityWriteSupport.numberingPending(isNew, desc.autoNumber(), doc.getNumber()));
            errors.throwIfAny();
        }
    }

    /** Save inside one transaction with the post-write record-scope check, so a violation rolls back. */
    private UUID save(DocumentDescriptor desc, DocumentObject doc, AccessSubject subject) {
        return store.inTransaction(() -> {
            DocumentObject saved = store.save(doc);
            jdbi.useHandle(h -> guard.requirePostImage(h, desc.javaClass(), desc.tableName(), saved.getId(), subject));
            return saved.getId();
        });
    }

    private DocumentObject load(DocumentDescriptor desc, UUID id) {
        DocumentObject doc = (DocumentObject) store.find(desc.javaClass(), id);
        if (doc == null) {
            throw new ServiceException(ServiceException.Status.NOT_FOUND);
        }
        return doc;
    }

    /** The stored document, 404 when it is missing or deletion-marked. */
    private DocumentObject loadLive(DocumentDescriptor desc, UUID id) {
        DocumentObject doc = load(desc, id);
        if (doc.isDeletionMark()) {
            throw new ServiceException(ServiceException.Status.NOT_FOUND);
        }
        return doc;
    }

    private static boolean changesAnything(DocumentDescriptor desc, Map<String, Object> body) {
        return body.containsKey("number") || body.containsKey("date")
                || desc.attributes().stream().anyMatch(a -> body.containsKey(a.fieldName()))
                || desc.tabularSections().stream().anyMatch(ts -> body.containsKey(ts.name()));
    }

    /** Header refs and the refs of every submitted line must point at records the subject may read. */
    private void requireReadableRefs(DocumentDescriptor desc, Map<String, Object> body, AccessSubject subject,
                                     Set<String> locked) {
        guard.requireReadableRefs(EntityBodyMapper.writable(desc.attributes(), "", locked), body, subject);
        TabularSectionWriteSupport.requireReadableRefs(desc.tabularSections(), body, guard, subject, locked);
    }

    /** Fields protected from this caller, including qualified paths for tabular columns. */
    public Set<String> lockedFields(DocumentDescriptor desc, AccessSubject subject) {
        return fieldWrites.lockedFields(desc.javaClass(), desc.attributes(), desc.tabularSections(), subject);
    }

    private static String asString(Object value) {
        return value == null ? null : value.toString();
    }

    private static int parseInt(Object value) {
        return value instanceof Number n ? n.intValue() : Integer.parseInt(value.toString());
    }

    private static LocalDateTime parseWriteDate(Object value, ValidationErrors errors) {
        try {
            return TemporalValues.toWriteLocalDateTime(value);
        } catch (RuntimeException invalid) {
            errors.field("date", "Date " + TemporalValues.LOCAL_DATE_TIME_WRITE_MESSAGE);
            return null;
        }
    }
}
