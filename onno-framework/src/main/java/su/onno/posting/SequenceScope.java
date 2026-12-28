package su.onno.posting;

import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.posting.RegisterReads.Sequence;

import org.jdbi.v3.core.Handle;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Finds the posted documents a change can affect, following sequence keys.
 *
 * <p>A changed sequence affects every later document that moves it. Each of those may compute
 * different movements in all of its own sequences, which affects the documents after it there, and
 * so on: a document that turns product A into product B carries a change of A's cost into B's.</p>
 */
final class SequenceScope {

    /** A place in the replay order; without an id, after every document of that date. */
    record Position(LocalDateTime date, UUID documentId) {

        boolean isBefore(LocalDateTime otherDate, UUID otherId) {
            int order = date.compareTo(otherDate);
            return order < 0 || order == 0 && documentId != null && documentId.compareTo(otherId) < 0;
        }

        boolean isBefore(Position other) {
            if (other.documentId() != null) return isBefore(other.date(), other.documentId());
            return date.compareTo(other.date()) < 0 || date.equals(other.date()) && documentId != null;
        }
    }

    private static final int KEYS_PER_STATEMENT = 500;
    private static final int DOCUMENTS_PER_STATEMENT = 1000;

    private final Handle handle;
    private final List<AccumulationRegisterDescriptor> registers;
    /** From where on each sequence is affected. */
    private final Map<Sequence, Position> affected = new HashMap<>();
    /** The affected documents and their dates in the register, without the requested document. */
    private final Map<UUID, LocalDateTime> documents = new HashMap<>();
    private final UUID requested;

    SequenceScope(Handle handle, MetadataRegistry registry, UUID requested) {
        this.handle = handle;
        this.registers = registry.allRegisters().stream().filter(RegisterReads::isChronological).toList();
        this.requested = requested;
    }

    /** Whether a sequence of a register without a key, that is a whole register, is affected. */
    boolean reachesUnkeyedRegister() {
        return registers.stream().filter(register -> register.sequenceKey().isEmpty())
                .anyMatch(register -> affected.keySet().stream()
                        .anyMatch(sequence -> sequence.register() == register.javaClass()));
    }

    /**
     * Marks {@code sequences} as affected after {@code position}.
     *
     * @return the documents this adds, with their dates
     */
    Map<UUID, LocalDateTime> affect(Collection<Sequence> sequences, Position position) {
        Map<Sequence, Position> open = new LinkedHashMap<>();
        for (Sequence sequence : sequences) mark(sequence, position, open);
        Map<UUID, LocalDateTime> added = new LinkedHashMap<>();
        while (!open.isEmpty()) {
            Map<UUID, LocalDateTime> found = documentsAfter(open);
            added.putAll(found);
            open = new LinkedHashMap<>();
            for (var entry : sequencesOf(found.keySet()).entrySet()) {
                Position own = new Position(found.get(entry.getKey()), entry.getKey());
                for (Sequence sequence : entry.getValue()) mark(sequence, own, open);
            }
        }
        return added;
    }

    private void mark(Sequence sequence, Position position, Map<Sequence, Position> open) {
        Position known = affected.get(sequence);
        if (known != null && !position.isBefore(known)) return;
        affected.put(sequence, position);
        open.put(sequence, position);
    }

    private Map<UUID, LocalDateTime> documentsAfter(Map<Sequence, Position> open) {
        Map<UUID, LocalDateTime> found = new LinkedHashMap<>();
        for (AccumulationRegisterDescriptor register : registers) {
            List<Sequence> sequences = open.keySet().stream()
                    .filter(sequence -> sequence.register() == register.javaClass()).toList();
            for (int from = 0; from < sequences.size(); from += KEYS_PER_STATEMENT) {
                List<Sequence> chunk = sequences.subList(from, Math.min(sequences.size(), from + KEYS_PER_STATEMENT));
                LocalDateTime earliest = chunk.stream().map(sequence -> open.get(sequence).date())
                        .min(LocalDateTime::compareTo).orElseThrow();
                var query = handle.createQuery("SELECT DISTINCT _document_ref, _period" + keyColumns(register)
                        + " FROM " + register.tableName() + " WHERE _active = TRUE AND _period >= :earliest"
                        + keyPredicate(register, chunk)).bind("earliest", earliest);
                bindKeys(query, chunk);
                query.map((rs, ctx) -> {
                    UUID document = rs.getObject("_document_ref", UUID.class);
                    LocalDateTime date = rs.getObject("_period", LocalDateTime.class);
                    Position start = open.get(new Sequence(register.javaClass(), key(register, rs)));
                    if (start != null && start.isBefore(date, document) && !document.equals(requested)
                            && documents.putIfAbsent(document, date) == null) {
                        found.put(document, date);
                    }
                    return document;
                }).list();
            }
        }
        return found;
    }

    /** The sequences the documents' active movements belong to. */
    Map<UUID, List<Sequence>> sequencesOf(Collection<UUID> documentIds) {
        Map<UUID, List<Sequence>> result = new LinkedHashMap<>();
        List<UUID> ids = List.copyOf(documentIds);
        for (int from = 0; from < ids.size(); from += DOCUMENTS_PER_STATEMENT) {
            List<UUID> chunk = ids.subList(from, Math.min(ids.size(), from + DOCUMENTS_PER_STATEMENT));
            for (AccumulationRegisterDescriptor register : registers) {
                handle.createQuery("SELECT DISTINCT _document_ref" + keyColumns(register) + " FROM "
                                + register.tableName() + " WHERE _active = TRUE AND _document_ref IN (<ids>)")
                        .bindList("ids", chunk)
                        .map((rs, ctx) -> result
                                .computeIfAbsent(rs.getObject("_document_ref", UUID.class), id -> new ArrayList<>())
                                .add(new Sequence(register.javaClass(), key(register, rs))))
                        .list();
            }
        }
        return result;
    }

    private static StoredKey key(AccumulationRegisterDescriptor register, java.sql.ResultSet rs)
            throws java.sql.SQLException {
        List<Object> values = new ArrayList<>();
        for (AttributeDescriptor dimension : register.sequenceKey()) values.add(rs.getObject(dimension.columnName()));
        return new StoredKey(register.sequenceKey(), values);
    }

    private static String keyColumns(AccumulationRegisterDescriptor register) {
        StringBuilder columns = new StringBuilder();
        for (AttributeDescriptor dimension : register.sequenceKey()) columns.append(", ").append(dimension.columnName());
        return columns.toString();
    }

    private static String keyPredicate(AccumulationRegisterDescriptor register, List<Sequence> sequences) {
        if (register.sequenceKey().isEmpty()) return "";
        List<String> alternatives = new ArrayList<>();
        for (int s = 0; s < sequences.size(); s++) {
            List<String> equal = new ArrayList<>();
            for (int d = 0; d < register.sequenceKey().size(); d++) {
                String column = register.sequenceKey().get(d).columnName();
                equal.add(sequences.get(s).key().values().get(d) == null
                        ? column + " IS NULL" : column + " = :k" + s + "_" + d);
            }
            alternatives.add("(" + String.join(" AND ", equal) + ")");
        }
        return " AND (" + String.join(" OR ", alternatives) + ")";
    }

    private static void bindKeys(org.jdbi.v3.core.statement.Query query, List<Sequence> sequences) {
        for (int s = 0; s < sequences.size(); s++) {
            List<Object> values = sequences.get(s).key().values();
            for (int d = 0; d < values.size(); d++) {
                if (values.get(d) != null) query.bind("k" + s + "_" + d, values.get(d));
            }
        }
    }
}
