package su.onno.web;

import su.onno.service.AccessService;
import su.onno.service.BatchRunner;
import su.onno.service.CommandService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.EntityJsonRepresentation;
import su.onno.access.AccessSubject;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.posting.PostingPreview;

import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/documents")
public class GenericDocumentController {

    private final AccessService access;
    private final DocumentQueryService query;
    private final DocumentCommandService commands;
    private final BatchRunner batch;

    // Absent when onno.media.enabled=false. A copy never points at the source's uploaded files:
    // a file's permissions and lifetime follow the record it was uploaded for.
    private org.springframework.beans.factory.ObjectProvider<su.onno.web.media.MediaProperties> mediaProperties;

    public void setMediaProperties(
            org.springframework.beans.factory.ObjectProvider<su.onno.web.media.MediaProperties> mediaProperties) {
        this.mediaProperties = mediaProperties;
    }

    private boolean copied(AttributeDescriptor attr, Object value) {
        if (attr.secret() || value == null) return false;
        var media = mediaProperties == null ? null : mediaProperties.getIfAvailable();
        return media == null || !media.holdsReference(value);
    }
    private su.onno.service.RelationWriteService relations;

    public GenericDocumentController(DocumentQueryService query,
                                     AccessService access,
                                     DocumentCommandService commands,
                                     BatchRunner batch) {
        this.query = query;
        this.access = access;
        this.commands = commands;
        this.batch = batch;
    }

    /**
     * Saves join-entity relations sent with a create/update ({@code @relations}) in the record's
     * transaction. Optional so the controller still constructs without it (tests, slim wiring).
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setRelations(su.onno.service.RelationWriteService relations) {
        this.relations = relations;
    }

    private Map<String, Object> withRelations(DocumentDescriptor desc, Map<String, Object> body, AccessSubject subject,
                                              java.util.function.Supplier<Map<String, Object>> write) {
        var related = su.onno.service.RelationWriteService.extract(body);
        if (related.isEmpty()) return write.get();
        if (relations == null) {
            throw new su.onno.service.ServiceException(su.onno.service.ServiceException.Status.BAD_REQUEST,
                    "Relation writes are not available");
        }
        return relations.write(desc.javaClass(), related, subject, write);
    }

    @GetMapping("/{name}/{id}")
    public Map<String, Object> get(@PathVariable String name, @PathVariable UUID id,
                                   @RequestParam(defaultValue = "logical") String representation,
                                   AccessSubject subject) {
        DocumentDescriptor desc = query.require(name);
        access.requireRead(subject, desc);
        return EntityJsonRepresentation.document(desc, query.get(subject, desc, id),
                EntityJsonRepresentation.parse(representation));
    }


    @PostMapping("/{name}")
    public Map<String, Object> create(@PathVariable String name, @RequestBody Map<String, Object> body,
                                      @RequestParam(defaultValue = "logical") String representation,
                                      AccessSubject subject) {
        DocumentDescriptor desc = query.require(name);
        EntityJsonRepresentation.Mode mode = EntityJsonRepresentation.parse(representation);
        return EntityJsonRepresentation.document(desc,
                withRelations(desc, body, subject, () -> commands.create(desc, body, subject)), mode);
    }

    /**
     * Create a copy of document {@code id}: same attributes and line items, fresh identity (new
     * id, next number), dated now, and — like any new document — unposted. Secret attributes are
     * not copied (reads are redacted, so a copy would store the sentinel). Runs through the normal
     * create path (lifecycle hooks, validation, write access). Powers the list's clipboard paste
     * (⌘C/⌘V).
     */
    @PostMapping("/{name}/{id}/duplicate")
    public Map<String, Object> duplicate(@PathVariable String name, @PathVariable UUID id,
                                         @RequestParam(defaultValue = "logical") String representation,
                                         AccessSubject subject) {
        DocumentDescriptor desc = query.require(name);
        access.requireRead(subject, desc); // create() enforces write below
        EntityJsonRepresentation.Mode mode = EntityJsonRepresentation.parse(representation);
        Map<String, Object> row = query.get(subject, desc, id);
        Map<String, Object> body = new LinkedHashMap<>();
        for (AttributeDescriptor attr : desc.attributes()) {
            Object v = row.get(attr.columnName());
            if (copied(attr, v)) {
                body.put(attr.fieldName(), v);
            }
        }
        // Line items ride under the section name as fieldName-keyed rows — the create() contract.
        for (TabularSectionDescriptor ts : desc.tabularSections()) {
            if (!(row.get(ts.name()) instanceof List<?> rows)) {
                continue;
            }
            List<Map<String, Object>> copies = new ArrayList<>();
            for (Object o : rows) {
                if (!(o instanceof Map<?, ?> m)) {
                    continue;
                }
                Map<String, Object> copy = new LinkedHashMap<>();
                for (AttributeDescriptor attr : ts.attributes()) {
                    Object v = m.get(attr.columnName());
                    if (copied(attr, v)) {
                        copy.put(attr.fieldName(), v);
                    }
                }
                copies.add(copy);
            }
            body.put(ts.name(), copies);
        }
        return EntityJsonRepresentation.document(desc, commands.create(desc, body, subject),
                mode);
    }

    @PutMapping("/{name}/{id}")
    public Map<String, Object> update(@PathVariable String name, @PathVariable UUID id,
                                      @RequestBody Map<String, Object> body,
                                      @RequestParam(defaultValue = "logical") String representation,
                                      AccessSubject subject) {
        DocumentDescriptor desc = query.require(name);
        EntityJsonRepresentation.Mode mode = EntityJsonRepresentation.parse(representation);
        return EntityJsonRepresentation.document(desc,
                withRelations(desc, body, subject, () -> commands.update(desc, id, body, subject)), mode);
    }

    /**
     * Dry-run validation for the form's live (as-you-type) feedback: runs the full write lifecycle —
     * declarative constraints, hooks, {@code HasBusinessRules} business rules (tabular rows included) —
     * against the submitted values without persisting, and reports
     * {@code {valid, fieldErrors, formErrors}} with 200 either way. The id-less form validates a
     * create; with {@code id}, the changes are overlaid onto the stored document first, exactly
     * like {@code PUT}.
     */
    @PostMapping({"/{name}/validate", "/{name}/{id}/validate"})
    public Map<String, Object> validate(@PathVariable String name,
                                        @PathVariable(required = false) UUID id,
                                        @RequestBody Map<String, Object> body,
                                        AccessSubject subject) {
        return commands.validate(query.require(name), id, body, subject);
    }

    @PostMapping("/{name}/{id}/post")
    public Map<String, Object> post(@PathVariable String name, @PathVariable UUID id,
                                    @RequestParam(defaultValue = "logical") String representation,
                                    AccessSubject subject) {
        DocumentDescriptor desc = query.require(name);
        EntityJsonRepresentation.Mode mode = EntityJsonRepresentation.parse(representation);
        return EntityJsonRepresentation.document(desc, commands.post(desc, id, subject),
                mode);
    }

    @GetMapping("/{name}/{id}/posting-preview")
    public PostingPreview postingPreview(@PathVariable String name, @PathVariable UUID id, AccessSubject subject) {
        return commands.postingPreview(query.require(name), id, subject);
    }

    @PostMapping("/{name}/{id}/unpost")
    public Map<String, Object> unpost(@PathVariable String name, @PathVariable UUID id,
                                      @RequestParam(defaultValue = "logical") String representation,
                                      AccessSubject subject) {
        DocumentDescriptor desc = query.require(name);
        EntityJsonRepresentation.Mode mode = EntityJsonRepresentation.parse(representation);
        return EntityJsonRepresentation.document(desc, commands.unpost(desc, id, subject),
                mode);
    }

    @DeleteMapping("/{name}/{id}")
    public void delete(@PathVariable String name, @PathVariable UUID id, AccessSubject subject) {
        commands.delete(query.require(name), id, subject);
    }

    /**
     * Soft-delete a set of documents in one request, like the single DELETE: a posted document is
     * not unposted but recorded as a failure (unpost it first). Per-id failures are recorded and the
     * batch continues; returns {@code {ok, failed, total}}. Ids run concurrently on the shared
     * {@link BatchRunner} pool ({@code onno.web.batch.parallelism}). Capped like the action batch
     * (see CommandService.BATCH_LIMIT).
     */
    @PostMapping("/{name}/batch-delete")
    public Map<String, Object> batchDelete(@PathVariable String name,
                                           @RequestBody Map<String, Object> body, AccessSubject subject) {
        DocumentDescriptor desc = query.require(name);
        List<UUID> ids = CommandService.idList(body);
        return batch.run(ids, rid -> commands.delete(desc, rid, subject));
    }
}
