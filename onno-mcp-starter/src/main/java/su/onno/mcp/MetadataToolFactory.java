package su.onno.mcp;

import su.onno.access.AccessSubject;
import su.onno.error.OnnoException;
import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.EnumerationDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.TabularSectionDescriptor;
import su.onno.process.ProcessDefinitions;
import su.onno.service.CatalogCommandService;
import su.onno.service.CatalogQueryService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.KeysetPage;
import su.onno.service.RegisterQueryService;
import su.onno.service.AccessService;
import su.onno.service.WebProperties;

import io.modelcontextprotocol.json.McpJsonMapper;
import io.modelcontextprotocol.server.McpServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.server.McpSyncServerExchange;
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import io.modelcontextprotocol.spec.McpSchema.Tool;
import io.modelcontextprotocol.spec.McpSchema.ToolAnnotations;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.BiFunction;

/**
 * Generates the MCP tool set generically from the {@link MetadataRegistry}.
 *
 * <p>Every tool resolves a descriptor by logical name, enforces access through
 * {@link AccessService} against the subject captured by {@link McpPrincipalContext},
 * and then delegates to the shared query/command services — the same code path the web
 * UI uses, including the caller's record scope ({@code RecordAccessPolicy}). There is no per-entity code: adding an entity to the application surfaces it
 * here automatically, and a {@code describe_metadata} discovery tool lets the model learn
 * entity, field, and enum names at runtime.
 */
public class MetadataToolFactory implements McpToolProvider {

    private final MetadataRegistry registry;
    private final ProcessDefinitions processDefinitions;
    private final AccessService access;
    private final CatalogQueryService catalogQuery;
    private final DocumentQueryService documentQuery;
    private final RegisterQueryService registerQuery;
    private final CatalogCommandService catalogCommands;
    private final DocumentCommandService documentCommands;
    private final OnnoMcpProperties properties;
    private final WebProperties webProperties;
    private final McpJsonMapper json;

    public MetadataToolFactory(MetadataRegistry registry, AccessService access,
                               CatalogQueryService catalogQuery, DocumentQueryService documentQuery,
                               RegisterQueryService registerQuery, CatalogCommandService catalogCommands,
                               DocumentCommandService documentCommands, OnnoMcpProperties properties,
                               McpJsonMapper json) {
        this(registry, null, access, catalogQuery, documentQuery, registerQuery,
                catalogCommands, documentCommands, properties, json);
    }

    public MetadataToolFactory(
            MetadataRegistry registry,
            ProcessDefinitions processDefinitions,
            AccessService access,
            CatalogQueryService catalogQuery,
            DocumentQueryService documentQuery,
            RegisterQueryService registerQuery,
            CatalogCommandService catalogCommands,
            DocumentCommandService documentCommands,
            OnnoMcpProperties properties,
            McpJsonMapper json
    ) {
        this(registry, processDefinitions, access, catalogQuery, documentQuery, registerQuery,
                catalogCommands, documentCommands, properties, new WebProperties(), json);
    }

    public MetadataToolFactory(
            MetadataRegistry registry,
            ProcessDefinitions processDefinitions,
            AccessService access,
            CatalogQueryService catalogQuery,
            DocumentQueryService documentQuery,
            RegisterQueryService registerQuery,
            CatalogCommandService catalogCommands,
            DocumentCommandService documentCommands,
            OnnoMcpProperties properties,
            WebProperties webProperties,
            McpJsonMapper json
    ) {
        this.registry = registry;
        this.processDefinitions = processDefinitions;
        this.access = access;
        this.catalogQuery = catalogQuery;
        this.documentQuery = documentQuery;
        this.registerQuery = registerQuery;
        this.catalogCommands = catalogCommands;
        this.documentCommands = documentCommands;
        this.properties = properties;
        this.webProperties = webProperties;
        this.json = json;
    }

    public List<SyncToolSpecification> build() {
        List<SyncToolSpecification> tools = new ArrayList<>();

        tools.add(readTool("describe_metadata",
                "Describe the business model",
                "Lists readable catalogs, documents and accumulation registers plus versioned typed "
                        + "process graphs, with fields and enum values. Call this first to discover the "
                        + "exact entity, field, and process names.",
                "{\"type\":\"object\",\"properties\":{"
                        + "\"kind\":{\"type\":\"string\",\"enum\":[\"catalog\",\"document\",\"register\",\"process\",\"all\"],"
                        + "\"description\":\"Restrict the description to one entity kind. Defaults to all.\"}}}",
                (exchange, args) -> describeMetadata(subject(exchange), optString(args, "kind"))));

        tools.add(readTool("list_catalog",
                "List catalog records",
                "Returns one keyset-paginated window of a catalog by logical name. Replay the opaque "
                        + "'nextCursor' while 'hasMore' is true. Optional 'query' searches code/description.",
                "{\"type\":\"object\",\"required\":[\"name\"],\"properties\":{"
                        + "\"name\":{\"type\":\"string\",\"description\":\"Catalog logical name (see describe_metadata).\"},"
                        + "\"query\":{\"type\":\"string\",\"description\":\"Optional search text.\"},"
                        + "\"cursor\":{\"type\":\"string\",\"description\":\"Opaque nextCursor from the prior result.\"},"
                        + "\"limit\":{\"type\":\"integer\",\"description\":\"Window size (1-500, default 100).\"}}}",
                (exchange, args) -> {
                    CatalogDescriptor desc = catalogQuery.require(requireString(args, "name"));
                    access.requireRead(subject(exchange), desc);
                    Integer limit = optInt(args, "limit");
                    KeysetPage page = catalogQuery.keysetPage(subject(exchange),
                            desc, optString(args, "cursor"), limit == null ? 100 : limit,
                            null, false, optString(args, "query"),
                            List.of(), List.of(), List.of(), List.of(), List.of(), List.of(), null);
                    return ok(pageResult(page));
                }));

        tools.add(readTool("get_catalog",
                "Get one catalog record",
                "Returns a single catalog record by id, with reference fields resolved.",
                idSchema("Catalog logical name (see describe_metadata)."),
                (exchange, args) -> {
                    CatalogDescriptor desc = catalogQuery.require(requireString(args, "name"));
                    access.requireRead(subject(exchange), desc);
                    return ok(catalogQuery.get(subject(exchange), desc, requireId(args)));
                }));

        tools.add(readTool("list_documents",
                "List documents",
                "Returns one newest-first keyset window of a document type. Replay the opaque "
                        + "'nextCursor' while 'hasMore' is true; optionally search or filter by date.",
                "{\"type\":\"object\",\"required\":[\"name\"],\"properties\":{"
                        + "\"name\":{\"type\":\"string\",\"description\":\"Document logical name (see describe_metadata).\"},"
                        + "\"query\":{\"type\":\"string\",\"description\":\"Optional search text.\"},"
                        + "\"from\":{\"type\":\"string\",\"description\":\"Optional inclusive start date/time (ISO-8601).\"},"
                        + "\"to\":{\"type\":\"string\",\"description\":\"Optional inclusive end date/time (ISO-8601).\"},"
                        + "\"cursor\":{\"type\":\"string\",\"description\":\"Opaque nextCursor from the prior result.\"},"
                        + "\"limit\":{\"type\":\"integer\",\"description\":\"Window size (1-500, default 100).\"}}}",
                (exchange, args) -> {
                    DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                    access.requireRead(subject(exchange), desc);
                    Integer limit = optInt(args, "limit");
                    KeysetPage page = documentQuery.keysetPage(subject(exchange),
                            desc, optString(args, "cursor"), limit == null ? 100 : limit,
                            null, true, optString(args, "query"),
                            optString(args, "from"), optString(args, "to"),
                            List.of(), List.of(), List.of(), List.of(), List.of(), List.of(), null);
                    return ok(pageResult(page));
                }));

        tools.add(readTool("get_document",
                "Get one document",
                "Returns a single document by id, including its tabular sections and resolved references.",
                idSchema("Document logical name (see describe_metadata)."),
                (exchange, args) -> {
                    DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                    access.requireRead(subject(exchange), desc);
                    return ok(documentQuery.get(subject(exchange), desc, requireId(args)));
                }));

        tools.add(readTool("register_balance",
                "Get accumulation register balances",
                "Returns one keyset window {rows,nextCursor,hasMore} of current or as-of balances for a "
                        + "BALANCE accumulation register, optionally narrowed by 'where'; default limit 100, "
                        + "maximum 500. Replay nextCursor to continue.",
                "{\"type\":\"object\",\"required\":[\"name\"],\"properties\":{"
                        + "\"name\":{\"type\":\"string\",\"description\":\"Register logical name (see describe_metadata).\"},"
                        + "\"asOf\":{\"type\":\"string\",\"description\":\"Optional inclusive cutoff: ISO-8601 local date-time (2024-03-31T18:00) or date (2024-03-31 = the whole day), no offset. Omit for current totals.\"},"
                        + "\"limit\":{\"type\":\"integer\",\"minimum\":1,\"maximum\":500,\"description\":\"Page size (default 100).\"},"
                        + "\"cursor\":{\"type\":\"string\",\"description\":\"Previous nextCursor.\"},"
                        + "\"where\":" + WHERE_SCHEMA.formatted("balance rows: dimension and resource field names (a resource compares its balance)") + "}}",
                (exchange, args) -> {
                    AccumulationRegisterDescriptor desc = registerQuery.require(requireString(args, "name"));
                    access.requireRead(subject(exchange), desc);
                    Integer limit = optInt(args, "limit");
                    if (limit != null && (limit < 1 || limit > 500)) {
                        throw new IllegalArgumentException("limit must be between 1 and 500");
                    }
                    return ok(logicalPage(desc, registerQuery.balancePage(subject(exchange), desc, null,
                            whereJson(args.get("where")), null, false, optString(args, "cursor"),
                            limit == null ? 100 : limit, optString(args, "asOf"))));
                }));

        tools.add(readTool("register_movements",
                "Get accumulation register movements",
                "Returns one keyset window {rows,nextCursor,hasMore} of active register movements, optionally "
                        + "filtered by an inclusive period range (ISO-8601) and 'where'; default limit 100, "
                        + "maximum 500, newest first. Replay nextCursor to continue.",
                "{\"type\":\"object\",\"required\":[\"name\"],\"properties\":{"
                        + "\"name\":{\"type\":\"string\",\"description\":\"Register logical name (see describe_metadata).\"},"
                        + "\"from\":{\"type\":\"string\",\"description\":\"Optional inclusive start period (ISO-8601).\"},"
                        + "\"to\":{\"type\":\"string\",\"description\":\"Optional inclusive end period (ISO-8601).\"},"
                        + "\"limit\":{\"type\":\"integer\",\"minimum\":1,\"maximum\":500,\"description\":\"Page size (default 100).\"},"
                        + "\"cursor\":{\"type\":\"string\",\"description\":\"Previous nextCursor.\"},"
                        + "\"sort\":{\"type\":\"string\",\"description\":\"Field to sort by: period (default), a dimension or a resource.\"},"
                        + "\"descending\":{\"type\":\"boolean\",\"description\":\"Descending order (default true).\"},"
                        + "\"where\":" + WHERE_SCHEMA.formatted("movement rows: dimension and resource field names, period, recorder (document id), movementType (RECEIPT/EXPENSE)") + "}}",
                (exchange, args) -> {
                    AccumulationRegisterDescriptor desc = registerQuery.require(requireString(args, "name"));
                    access.requireRead(subject(exchange), desc);
                    Integer limit = optInt(args, "limit");
                    if (limit != null && (limit < 1 || limit > 500)) {
                        throw new IllegalArgumentException("limit must be between 1 and 500");
                    }
                    return ok(logicalPage(desc, registerQuery.movementsPage(subject(exchange), desc,
                            optString(args, "from"), optString(args, "to"), null, whereJson(args.get("where")),
                            optString(args, "sort"), !Boolean.FALSE.equals(args.get("descending")),
                            optString(args, "cursor"), limit == null ? 100 : limit)));
                }));

        if (properties.isWritesEnabled() && !webProperties.isReadOnly()) {
            tools.add(writeTool("create_catalog",
                    "Create a catalog record",
                    "Creates a new catalog record. 'values' may include code, description and any attribute field. "
                            + "For hierarchical catalogs only (see describe_metadata), it can also include "
                            + "folder (boolean) and parent (id). Returns the created record.",
                    valuesSchema("Catalog logical name (see describe_metadata).", false),
                    (exchange, args) -> {
                        CatalogDescriptor desc = catalogQuery.require(requireString(args, "name"));
                        return ok(catalogCommands.create(desc, values(args), subject(exchange)));
                    }));

            tools.add(writeTool("update_catalog",
                    "Update a catalog record",
                    "Updates fields of an existing catalog record by id. Only keys present in 'values' are "
                            + "changed; include 'version' for optimistic locking. "
                            + "Folder and parent are available only for hierarchical catalogs. Returns the updated record.",
                    valuesSchema("Catalog logical name (see describe_metadata).", true),
                    (exchange, args) -> {
                        CatalogDescriptor desc = catalogQuery.require(requireString(args, "name"));
                        return ok(catalogCommands.update(desc, requireId(args), values(args), subject(exchange)));
                    }));

            tools.add(destructiveTool("delete_catalog",
                    "Delete a catalog record",
                    "Soft-deletes an existing catalog record by id. Returns a small acknowledgement.",
                    idSchema("Catalog logical name (see describe_metadata)."),
                    (exchange, args) -> {
                        CatalogDescriptor desc = catalogQuery.require(requireString(args, "name"));
                        UUID id = requireId(args);
                        catalogCommands.delete(desc, id, subject(exchange));
                        return ok(Map.of("deleted", true, "entityType", "catalog",
                                "name", desc.logicalName(), "id", id.toString()));
                    }));

            tools.add(writeTool("create_document",
                    "Create a document",
                    "Creates a new (unposted) document. 'values' may include number, date, attribute fields, "
                            + "and tabular sections (each a list of row objects keyed by section name). "
                            + "Returns the created document. Use post_document to post it to registers.",
                    valuesSchema("Document logical name (see describe_metadata).", false),
                    (exchange, args) -> {
                        DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                        return ok(documentCommands.create(desc, values(args), subject(exchange)));
                    }));

            tools.add(writeTool("update_document",
                    "Update a document",
                    "Updates an existing document by id. Only keys present in 'values' are changed; include "
                            + "'version' for optimistic locking. Returns the updated document.",
                    valuesSchema("Document logical name (see describe_metadata).", true),
                    (exchange, args) -> {
                        DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                        return ok(documentCommands.update(desc, requireId(args), values(args), subject(exchange)));
                    }));

            tools.add(destructiveTool("delete_document",
                    "Delete a document",
                    "Soft-deletes an existing document by id. A posted document is rejected: unpost it first. "
                            + "Returns a small acknowledgement.",
                    idSchema("Document logical name (see describe_metadata)."),
                    (exchange, args) -> {
                        DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                        UUID id = requireId(args);
                        documentCommands.delete(desc, id, subject(exchange));
                        return ok(Map.of("deleted", true, "entityType", "document",
                                "name", desc.logicalName(), "id", id.toString()));
                    }));
        }

        if (properties.isPostingEnabled()) {
            tools.add(readTool("posting_preview",
                    "Preview document posting",
                    "Computes the register movements a document WOULD make if posted, without writing "
                            + "anything. Safe, read-only.",
                    idSchema("Document logical name (see describe_metadata)."),
                    (exchange, args) -> {
                        DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                        return ok(documentCommands.postingPreview(desc, requireId(args), subject(exchange)));
                    }));

        }

        if (properties.isPostingEnabled() && !webProperties.isReadOnly()) {
            tools.add(writeTool("post_document",
                    "Post a document",
                    "Posts a document, writing its movements to the accumulation/information registers. "
                            + "This has ledger side-effects. Returns the posted document.",
                    idSchema("Document logical name (see describe_metadata)."),
                    (exchange, args) -> {
                        DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                        return ok(documentCommands.post(desc, requireId(args), subject(exchange)));
                    }));

            tools.add(writeTool("unpost_document",
                    "Unpost a document",
                    "Reverses a document's posting, removing its register movements. Returns the document.",
                    idSchema("Document logical name (see describe_metadata)."),
                    (exchange, args) -> {
                        DocumentDescriptor desc = documentQuery.require(requireString(args, "name"));
                        return ok(documentCommands.unpost(desc, requireId(args), subject(exchange)));
                    }));
        }

        return tools;
    }

    @Override
    public List<SyncToolSpecification> tools() {
        return build();
    }

    // ---- describe_metadata ------------------------------------------------------------

    private CallToolResult describeMetadata(AccessSubject principal, String kind) {
        String k = kind == null ? "all" : kind.toLowerCase();
        Map<String, Object> out = new LinkedHashMap<>();

        if (k.equals("all") || k.equals("catalog")) {
            List<Map<String, Object>> catalogs = new ArrayList<>();
            for (CatalogDescriptor d : registry.allCatalogs()) {
                if (!access.canRead(principal, d)) continue;
                Map<String, Object> e = new LinkedHashMap<>();
                e.put("name", d.logicalName());
                e.put("hierarchical", d.hierarchical());
                e.put("writable", writesAllowed() && access.canWrite(principal, d));
                e.put("fields", fields(d.attributes()));
                describeSections(e, d.tabularSections());
                catalogs.add(e);
            }
            out.put("catalogs", catalogs);
        }

        if (k.equals("all") || k.equals("document")) {
            List<Map<String, Object>> documents = new ArrayList<>();
            for (DocumentDescriptor d : registry.allDocuments()) {
                if (!access.canRead(principal, d)) continue;
                Map<String, Object> e = new LinkedHashMap<>();
                e.put("name", d.logicalName());
                e.put("writable", writesAllowed() && access.canWrite(principal, d));
                e.put("postingEnabled", properties.isPostingEnabled()
                        && !webProperties.isReadOnly() && access.canWrite(principal, d));
                e.put("fields", fields(d.attributes()));
                describeSections(e, d.tabularSections());
                documents.add(e);
            }
            out.put("documents", documents);
        }

        if (k.equals("all") || k.equals("register")) {
            List<Map<String, Object>> registers = new ArrayList<>();
            for (AccumulationRegisterDescriptor d : registry.allRegisters()) {
                if (!access.canRead(principal, d)) continue;
                Map<String, Object> e = new LinkedHashMap<>();
                e.put("name", d.logicalName());
                e.put("type", d.accumulationType() == null ? null : d.accumulationType().name());
                e.put("allowNegative", d.allowNegative());
                e.put("postingOrder", d.postingOrder().name());
                e.put("dimensions", fields(d.dimensions()));
                e.put("resources", fields(d.resources()));
                registers.add(e);
            }
            out.put("registers", registers);
        }

        if ((k.equals("all") || k.equals("process"))
                && processDefinitions != null
                && principal != null) {
            List<Map<String, Object>> processes = new ArrayList<>();
            processDefinitions.all().forEach(definition -> {
                Map<String, Object> process = new LinkedHashMap<>();
                process.put("key", definition.key());
                process.put("title", definition.title());
                process.put("version", definition.version());
                process.put("payloadType", definition.payloadType().getName());
                process.put("graph", definition.graph().descriptor());
                processes.add(process);
            });
            out.put("processes", processes);
        }

        if (k.equals("all")) {
            List<Map<String, Object>> enums = new ArrayList<>();
            for (EnumerationDescriptor d : registry.allEnumerations()) {
                Map<String, Object> e = new LinkedHashMap<>();
                e.put("name", d.logicalName());
                List<String> values = new ArrayList<>();
                d.values().forEach(v -> values.add(v.name() + "=" + v.id()));
                e.put("values", values);
                enums.add(e);
            }
            out.put("enumerations", enums);
        }

        return ok(out);
    }

    private boolean writesAllowed() {
        return properties.isWritesEnabled() && !webProperties.isReadOnly();
    }

    private List<Map<String, Object>> fields(List<AttributeDescriptor> attributes) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (AttributeDescriptor a : attributes) {
            Map<String, Object> f = new LinkedHashMap<>();
            f.put("field", a.fieldName());
            f.put("label", a.displayName());
            f.put("type", a.isRef() ? "ref" : a.javaType().getSimpleName());
            if (a.isRef() && a.refTarget() != null && !a.refTarget().isBlank()) {
                f.put("refTarget", a.refTarget());
            }
            if (a.isPolymorphicRef()) {
                f.put("type", "polymorphic-ref");
                f.put("refTargets", a.refTargets().stream().map(target -> Map.of(
                        "kind", target.kind(),
                        "name", target.logicalName(),
                        "javaType", target.javaTypeName()
                )).toList());
            }
            String format = temporalFormat(a.javaType());
            if (format != null) f.put("format", format);
            if (a.required()) f.put("required", true);
            out.add(f);
        }
        return out;
    }

    /** The write/read string shape of a temporal field, so an agent does not have to guess it. */
    static String temporalFormat(Class<?> type) {
        if (type == java.time.LocalDate.class) return "yyyy-MM-dd";
        if (type == java.time.LocalDateTime.class) return "yyyy-MM-ddTHH:mm[:ss] (wall time, no offset)";
        if (type == java.time.LocalTime.class) return "HH:mm[:ss] (time of day, no zone)";
        if (type == java.time.Instant.class) {
            return "yyyy-MM-ddTHH:mm[:ss]Z or with ±HH:mm offset (absolute moment; read back in UTC)";
        }
        return null;
    }

    // ---- tool construction ------------------------------------------------------------

    private SyncToolSpecification readTool(String name, String title, String description, String schema,
                                           BiFunction<McpSyncServerExchange, Map<String, Object>, CallToolResult> body) {
        return tool(name, title, description, schema,
                new ToolAnnotations(null, true, false, false, false, false), body);
    }

    private SyncToolSpecification writeTool(String name, String title, String description, String schema,
                                            BiFunction<McpSyncServerExchange, Map<String, Object>, CallToolResult> body) {
        return tool(name, title, description, schema,
                new ToolAnnotations(null, false, false, false, false, false), body);
    }

    private SyncToolSpecification destructiveTool(String name, String title, String description, String schema,
                                                  BiFunction<McpSyncServerExchange, Map<String, Object>, CallToolResult> body) {
        return tool(name, title, description, schema,
                new ToolAnnotations(null, false, true, false, false, false), body);
    }

    private SyncToolSpecification tool(String name, String title, String description, String schema,
                                       ToolAnnotations annotations,
                                       BiFunction<McpSyncServerExchange, Map<String, Object>, CallToolResult> body) {
        Tool tool = Tool.builder()
                .name(name)
                .title(title)
                .description(description)
                .inputSchema(json, schema)
                .annotations(annotations)
                .build();
        BiFunction<McpSyncServerExchange, CallToolRequest, CallToolResult> handler = (exchange, request) -> {
            Map<String, Object> args = request.arguments() == null ? Map.of() : request.arguments();
            try {
                return body.apply(exchange, args);
            } catch (su.onno.validation.ValidationException invalid) {
                return CallToolResult.builder().isError(true).addTextContent(invalid.getMessage())
                        .structuredContent(Map.of("message", invalid.getMessage(),
                                "fieldErrors", invalid.fieldErrors(), "formErrors", invalid.formErrors()))
                        .build();
            } catch (org.springframework.web.server.ResponseStatusException e) {
                return error(e.getReason() == null ? e.getMessage() : e.getReason());
            } catch (OnnoException e) {
                // ServiceException included: an internal failure never shows its message.
                return error(e.kind() == OnnoException.Kind.INTERNAL ? "An unexpected server error occurred"
                        : e.getMessage() == null ? e.code() : e.getMessage());
            } catch (IllegalArgumentException e) {
                return error(e.getMessage());
            } catch (Exception e) {
                return error(e.getClass().getSimpleName() + ": " + e.getMessage());
            }
        };
        return SyncToolSpecification.builder().tool(tool).callHandler(handler).build();
    }

    // ---- result + argument helpers ----------------------------------------------------

    private static Map<String, Object> pageResult(KeysetPage page) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("rows", page.rows());
        result.put("nextCursor", page.nextCursor());
        result.put("hasMore", page.hasMore());
        return result;
    }

    private CallToolResult ok(Object value) {
        try {
            return CallToolResult.builder()
                    .addTextContent(json.writeValueAsString(value))
                    .structuredContent(Map.of("result", value))
                    .build();
        } catch (Exception e) {
            return error("Failed to serialize result: " + e.getMessage());
        }
    }

    private CallToolResult error(String message) {
        return CallToolResult.builder().isError(true).addTextContent(message == null ? "error" : message).build();
    }

    private static AccessSubject subject(McpSyncServerExchange exchange) {
        return McpPrincipalContext.subject(exchange);
    }

    private static String requireString(Map<String, Object> args, String key) {
        Object v = args.get(key);
        if (v == null || v.toString().isBlank()) {
            throw new IllegalArgumentException("Missing required argument: " + key);
        }
        return v.toString();
    }

    private static String optString(Map<String, Object> args, String key) {
        Object v = args.get(key);
        return v == null || v.toString().isBlank() ? null : v.toString();
    }

    private static Integer optInt(Map<String, Object> args, String key) {
        Object v = args.get(key);
        if (v == null) return null;
        if (v instanceof Number n) return n.intValue();
        return Integer.parseInt(v.toString());
    }

    private static UUID requireId(Map<String, Object> args) {
        String v = requireString(args, "id");
        try {
            return UUID.fromString(v);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Argument 'id' must be a UUID: " + v);
        }
    }

    private static Map<String, Object> values(Map<String, Object> args) {
        Object v = args.get("values");
        Map<String, Object> out = new LinkedHashMap<>();
        if (v instanceof Map<?, ?> m) {
            // Copy into a checked map (keys stringified) rather than an unchecked cast that
            // assumes the client sent String keys.
            for (Map.Entry<?, ?> e : m.entrySet()) {
                out.put(String.valueOf(e.getKey()), e.getValue());
            }
        }
        return out;
    }

    /** The JSON schema of a {@code where} argument; {@code %s} names what its keys are. */
    /** A register keyset window with its rows in the logical vocabulary. */
    private static Map<String, Object> logicalPage(AccumulationRegisterDescriptor desc,
                                                   su.onno.query.KeysetWindow.Page<Map<String, Object>> page) {
        Map<String, Object> out = su.onno.service.KeysetWindow.envelope(page);
        out.put("rows", RegisterQueryService.logical(desc, page.rows()));
        return out;
    }

    private static final String WHERE_SCHEMA = "{\"type\":\"object\",\"description\":\"Optional predicate over the %s. "
            + "A value means equality, null means no value; operators: {eq, not, in, notIn, gt, gte, lt, lte, "
            + "contains, startsWith}; combine with and/or/not. References and enums take id strings (an enum "
            + "also its constant name). Example: {\\\"warehouse\\\": \\\"<id>\\\", \\\"quantity\\\": {\\\"gt\\\": 0}}\"}";

    /** A {@code where} argument (an object, or JSON text) as the JSON text the query services compile. */
    private String whereJson(Object where) {
        if (where == null) return null;
        if (where instanceof String text) return text.isBlank() ? null : text;
        try {
            return json.writeValueAsString(where);
        } catch (Exception e) {
            throw new IllegalArgumentException("Argument 'where' must be a JSON object");
        }
    }

    private static String idSchema(String nameDescription) {
        return "{\"type\":\"object\",\"required\":[\"name\",\"id\"],\"properties\":{"
                + "\"name\":{\"type\":\"string\",\"description\":\"" + nameDescription + "\"},"
                + "\"id\":{\"type\":\"string\",\"description\":\"Record id (UUID).\"}}}";
    }

    private static String valuesSchema(String nameDescription, boolean withId) {
        StringBuilder required = new StringBuilder("[\"name\",\"values\"");
        StringBuilder props = new StringBuilder();
        props.append("\"name\":{\"type\":\"string\",\"description\":\"").append(nameDescription).append("\"},");
        if (withId) {
            required.append(",\"id\"");
            props.append("\"id\":{\"type\":\"string\",\"description\":\"Record id (UUID).\"},");
        }
        props.append("\"values\":{\"type\":\"object\",\"description\":\"Field values keyed by field name "
                + "(see describe_metadata). Reference fields take an id string; enum fields take the "
                + "constant name (or its id).\"}");
        required.append("]");
        return "{\"type\":\"object\",\"required\":" + required + ",\"properties\":{" + props + "}}";
    }
    private void describeSections(Map<String, Object> e, List<TabularSectionDescriptor> descriptors) {
        List<Map<String, Object>> sections = new ArrayList<>();
        for (TabularSectionDescriptor ts : descriptors) {
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("name", ts.name());
            s.put("fields", fields(ts.attributes()));
            sections.add(s);
        }
        if (!sections.isEmpty()) e.put("tabularSections", sections);
    }

}
