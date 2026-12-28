package su.onno.posting;

import su.onno.error.FrameworkException;
import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.AttributeDescriptor;
import su.onno.model.DocumentObject;
import su.onno.model.PostingOrder;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * The register reads of one {@code handlePosting} run. A register's sequence key promises that a
 * document's movements depend only on the sequences it writes to; restoration relies on it to leave
 * other documents alone, so every run is checked against what it actually read.
 */
final class RegisterReads {

    /** One sequence of one chronological register; the whole register when it declares no key. */
    record Sequence(Class<?> register, StoredKey key) {
    }

    /** {@code keys} is null when the read was not limited to certain sequences. */
    private record Read(AccumulationRegisterDescriptor register, Set<StoredKey> keys) {
    }

    private static final ThreadLocal<RegisterReads> CURRENT = new ThreadLocal<>();

    private final List<Read> reads = new ArrayList<>();

    static RegisterReads current() {
        return CURRENT.get();
    }

    /** Collects what {@code action} reads on this thread. */
    void during(Runnable action) {
        RegisterReads outer = CURRENT.get();
        CURRENT.set(this);
        try {
            action.run();
        } finally {
            if (outer == null) CURRENT.remove();
            else CURRENT.set(outer);
        }
    }

    void add(AccumulationRegisterDescriptor register, Set<StoredKey> keys) {
        reads.add(new Read(register, keys));
    }

    static boolean isChronological(AccumulationRegisterDescriptor register) {
        return register.postingOrder() == PostingOrder.CHRONOLOGICAL;
    }

    /** The sequences read, as far as the reads were limited to certain ones. */
    Set<Sequence> sequences() {
        Set<Sequence> result = new LinkedHashSet<>();
        for (Read read : reads) {
            if (!isChronological(read.register()) || read.keys() == null) continue;
            read.keys().forEach(key -> result.add(new Sequence(read.register().javaClass(), key)));
        }
        return result;
    }

    /**
     * Rejects a run that contradicts a declared sequence key.
     *
     * @param written the sequences the run staged movements for
     * @param keyed   whether a register declares a sequence key
     */
    void verify(DocumentObject document, Set<Sequence> written, Collection<Class<?>> keyed) {
        if (written.isEmpty()) return; // not part of any sequence, so never replayed
        boolean writesKeyed = written.stream().anyMatch(sequence -> keyed.contains(sequence.register()));
        for (Read read : reads) {
            AccumulationRegisterDescriptor register = read.register();
            if (keyed.contains(register.javaClass())) {
                if (read.keys() == null) {
                    throw violation(document, register, "reads it without limiting the read to a sequence key");
                }
                for (StoredKey key : read.keys()) {
                    if (!written.contains(new Sequence(register.javaClass(), key))) {
                        throw violation(document, register, "reads the sequence " + key
                                + " without writing a movement to it");
                    }
                }
            } else if (writesKeyed && !(isChronological(register)
                    && written.stream().anyMatch(sequence -> sequence.register() == register.javaClass()))) {
                throw new FrameworkException(document.getClass().getName() + " moves a register with a sequence key"
                        + " and also reads register \"" + register.logicalName() + "\", which has none, so a backdated"
                        + " change could not find the documents it affects. Read only sequences the document writes to,"
                        + " or remove @Dimension(sequenceKey = true).");
            }
        }
    }

    private static FrameworkException violation(DocumentObject document, AccumulationRegisterDescriptor register,
                                                String reason) {
        String key = register.sequenceKey().stream().map(AttributeDescriptor::fieldName)
                .collect(Collectors.joining(", "));
        return new FrameworkException("Register \"" + register.logicalName() + "\" declares the sequence key ("
                + key + "), but " + document.getClass().getName() + ".handlePosting " + reason
                + ". A backdated change would not find this document. Filter every read by the key and write a"
                + " movement (its quantity may be zero) to every sequence the document reads, or remove"
                + " @Dimension(sequenceKey = true).");
    }
}
