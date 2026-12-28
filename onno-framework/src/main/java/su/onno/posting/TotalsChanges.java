package su.onno.posting;

import su.onno.model.AccumulationRecord;

import org.jdbi.v3.core.Handle;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * The net change of every register total one posting operation makes.
 *
 * <p>Changing a totals row locks it until the transaction ends, so two operations that reach the
 * same rows in different orders deadlock. An operation therefore collects all of its changes here
 * and writes them in one pass, sorted by totals table and then by dimension values: the same order
 * for every operation on every node, whatever the order of document lines or registers.</p>
 */
final class TotalsChanges {

    private final Map<String, RegisterPersistence<?>> registers = new TreeMap<>();
    private final Map<String, TreeMap<StoredKey, BigDecimal[]>> changes = new TreeMap<>();

    /** Adds the effect of new movements. */
    <T extends AccumulationRecord> void addMovements(RegisterPersistence<T> register, List<T> records) {
        for (T record : records) {
            add(register, register.totalsKey(record), register.signedResources(record));
        }
    }

    /** Takes the locks of {@code records}' totals rows in order without changing them. */
    <T extends AccumulationRecord> void lockMovements(RegisterPersistence<T> register, List<T> records) {
        for (T record : records) {
            add(register, register.totalsKey(record), register.noResources());
        }
    }

    void add(RegisterPersistence<?> register, StoredKey key, BigDecimal[] amounts) {
        if (!register.keepsTotals()) return;
        String table = register.getDescriptor().totalsTableName();
        registers.put(table, register);
        changes.computeIfAbsent(table, ignored -> new TreeMap<>()).merge(key, amounts, TotalsChanges::sum);
    }

    /**
     * Writes the changes in the global order.
     *
     * @param insertMissing whether a totals row that does not exist yet is created
     */
    void write(Handle handle, boolean insertMissing) {
        changes.forEach((table, rows) -> registers.get(table).changeTotals(handle, rows, insertMissing));
    }

    /** The totals rows changed so far, by register. */
    Map<RegisterPersistence<?>, Set<StoredKey>> rows() {
        Map<RegisterPersistence<?>, Set<StoredKey>> rows = new LinkedHashMap<>();
        changes.forEach((table, keys) -> rows.put(registers.get(table), Set.copyOf(keys.keySet())));
        return rows;
    }

    /** The totals rows of which the changes lower a resource, by register. */
    Map<RegisterPersistence<?>, Set<StoredKey>> loweredRows() {
        Map<RegisterPersistence<?>, Set<StoredKey>> rows = new LinkedHashMap<>();
        changes.forEach((table, amounts) -> {
            Set<StoredKey> lowered = new LinkedHashSet<>();
            amounts.forEach((key, change) -> {
                if (Arrays.stream(change).anyMatch(amount -> amount.signum() < 0)) lowered.add(key);
            });
            if (!lowered.isEmpty()) rows.put(registers.get(table), lowered);
        });
        return rows;
    }

    private static BigDecimal[] sum(BigDecimal[] left, BigDecimal[] right) {
        BigDecimal[] result = new BigDecimal[left.length];
        for (int i = 0; i < left.length; i++) result[i] = left[i].add(right[i]);
        return result;
    }
}
