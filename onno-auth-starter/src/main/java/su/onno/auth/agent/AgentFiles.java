package su.onno.auth.agent;

import com.fasterxml.jackson.annotation.JsonIgnore;
import org.springframework.http.HttpStatus;
import su.onno.agent.spi.AgentFileReader;

import java.io.Serializable;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static su.onno.auth.agent.AgentHttp.failure;

/**
 * The files users attach to their messages. The conversation, and with it the HTTP session, only
 * knows their names; the content stays in this instance's memory for follow-up questions, for an hour
 * after its last use and while there is room. When it is gone the model is told to ask for it again.
 */
final class AgentFiles {
    static final int MAX_FILES = 5;
    /** All files of one message together; also what one request to the provider carries at most. */
    static final int MAX_BYTES = 10 * 1024 * 1024;
    /** A message as JSON, its files in Base64. */
    static final long MAX_REQUEST_BYTES = 14 * 1024 * 1024;
    /** Text is read word by word, so a model's context is full long before {@link #MAX_BYTES}. */
    static final int MAX_TEXT_BYTES = 200 * 1024;
    private static final int KEEP_BYTES = 64 * 1024 * 1024;
    /** Counted on top of the content, so that many tiny files fill the store too. */
    private static final int ENTRY_BYTES = 1024;
    private static final Duration KEEP_FOR = Duration.ofHours(1);
    private static final int MAX_NAME_LENGTH = 120;
    private static final String TEXT = "text/plain";

    /** What the browser sends; {@code data} is Base64 in the JSON. */
    record Upload(String name, byte[] data) {}

    /** What the conversation remembers and the browser shows. */
    record Info(@JsonIgnore UUID id, String name, String type, long size) implements Serializable {}

    record Attached(Info info, byte[] data) {
        String name() { return info.name(); }
        boolean image() { return info.type().startsWith("image/"); }
        boolean text() { return info.type().equals(TEXT); }
        String dataUrl() { return "data:" + info.type() + ";base64," + Base64.getEncoder().encodeToString(data); }
    }

    private record Kept(Attached file, Instant until) {}

    /** Least recently used first. */
    private final LinkedHashMap<UUID, Kept> kept = new LinkedHashMap<>();
    private long keptBytes;
    private boolean expiring;

    /** The uploads, once they are known to be something a model can read. The content decides, not the name. */
    static List<Attached> accept(List<Upload> uploads) {
        return accept(uploads, (data, maxLength) -> null);
    }

    /** @param reader makes text of what the model could not read itself; that text is all that is kept */
    static List<Attached> accept(List<Upload> uploads, AgentFileReader reader) {
        if (uploads == null || uploads.isEmpty()) return List.of();
        if (uploads.size() > MAX_FILES) throw failure(HttpStatus.BAD_REQUEST, "agent.error.fileCount");
        var files = new ArrayList<Attached>();
        long bytes = 0;
        long textBytes = 0;
        for (var upload : uploads) {
            if (upload == null || upload.data() == null) throw failure(HttpStatus.BAD_REQUEST, "agent.error.fileType");
            byte[] data = upload.data();
            bytes += data.length;
            if (bytes > MAX_BYTES) throw failure(HttpStatus.BAD_REQUEST, "agent.error.fileSize");
            int size = data.length;
            String type = type(data);
            if (type == null) {
                String text = reader.read(data, MAX_TEXT_BYTES);
                if (text == null) throw failure(HttpStatus.BAD_REQUEST, "agent.error.fileType");
                data = text.getBytes(StandardCharsets.UTF_8);
                type = TEXT;
            }
            if (type.equals(TEXT)) textBytes += data.length;
            if (textBytes > MAX_TEXT_BYTES) throw failure(HttpStatus.BAD_REQUEST, "agent.error.fileText");
            files.add(new Attached(new Info(UUID.randomUUID(), name(upload.name()), type, size), data));
        }
        return List.copyOf(files);
    }

    synchronized void keep(List<Attached> files) {
        for (var file : files) put(file);
    }

    synchronized void forget(List<Info> files) {
        if (files != null) files.forEach(file -> drop(file.id()));
    }

    /**
     * The conversation as the provider gets it: text files written out, the others beside the text.
     * The newest files come first when they do not all fit.
     *
     * @param attached the files of the last message, which are not kept yet
     */
    List<AgentProvider.Turn> turns(List<AgentController.Message> messages, List<Attached> attached) {
        var turns = new ArrayList<AgentProvider.Turn>();
        long bytes = MAX_BYTES;
        long textBytes = 2 * MAX_TEXT_BYTES;
        for (int i = messages.size() - 1; i >= 0; i--) {
            var message = messages.get(i);
            var text = new StringBuilder(message.text());
            var beside = new ArrayList<Attached>();
            for (var info : message.files() == null ? List.<Info>of() : message.files()) {
                var file = attached.stream().filter(candidate -> candidate.info().equals(info)).findFirst().orElseGet(() -> find(info));
                if (file == null || file.data().length > bytes || file.text() && file.data().length > textBytes) {
                    text.append("\n\n[The attached file \"").append(info.name())
                            .append("\" is no longer available. Ask the user to attach it again if you need it.]");
                    continue;
                }
                bytes -= file.data().length;
                renew(info);
                if (file.text()) {
                    textBytes -= file.data().length;
                    // The id is unknown to whoever wrote the file, so its text cannot end the file early.
                    text.append("\n\n<attached_file_").append(info.id()).append(" name=\"").append(info.name()).append("\">\n")
                            .append(new String(file.data(), StandardCharsets.UTF_8))
                            .append("\n</attached_file_").append(info.id()).append('>');
                } else {
                    beside.add(file);
                }
            }
            turns.addFirst(new AgentProvider.Turn(message.role(), text.toString().strip(), List.copyOf(beside)));
        }
        return turns;
    }

    private synchronized Attached find(Info info) {
        var found = kept.get(info.id());
        if (found == null || found.until().isBefore(Instant.now())) return null;
        return found.file();
    }

    /** Only what is used stays longer: a file that no longer fits must not crowd out one that does. */
    private synchronized void renew(Info info) {
        var found = kept.get(info.id());
        if (found != null) put(found.file());
    }

    private void put(Attached file) {
        drop(file.info().id());
        kept.put(file.info().id(), new Kept(file, Instant.now().plus(KEEP_FOR)));
        keptBytes += file.data().length + ENTRY_BYTES;
        while (keptBytes > KEEP_BYTES) drop(kept.firstEntry().getKey());
        expireLater();
    }

    /** One timer at a time, however many files there are. */
    private void expireLater() {
        if (expiring || kept.isEmpty()) return;
        expiring = true;
        long wait = Duration.between(Instant.now(), kept.firstEntry().getValue().until()).toSeconds() + 1;
        CompletableFuture.delayedExecutor(Math.max(1, wait), TimeUnit.SECONDS).execute(this::expire);
    }

    private synchronized void expire() {
        var now = Instant.now();
        while (!kept.isEmpty() && kept.firstEntry().getValue().until().isBefore(now)) drop(kept.firstEntry().getKey());
        expiring = false;
        expireLater();
    }

    private void drop(UUID id) {
        var dropped = kept.remove(id);
        if (dropped != null) keptBytes -= dropped.file().data().length + ENTRY_BYTES;
    }

    /** What the model can read as it is, or {@code null}. */
    private static String type(byte[] data) {
        if (startsWith(data, 0, 0x89, 'P', 'N', 'G')) return "image/png";
        if (startsWith(data, 0, 0xFF, 0xD8, 0xFF)) return "image/jpeg";
        if (startsWith(data, 0, 'G', 'I', 'F', '8')) return "image/gif";
        if (startsWith(data, 0, 'R', 'I', 'F', 'F') && startsWith(data, 8, 'W', 'E', 'B', 'P')) return "image/webp";
        if (startsWith(data, 0, '%', 'P', 'D', 'F', '-')) return "application/pdf";
        try {
            var text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data));
            if (text.chars().noneMatch(character -> character == 0)) return TEXT;
        } catch (CharacterCodingException notText) {
            // Like any other binary format.
        }
        return null;
    }

    private static boolean startsWith(byte[] data, int offset, int... expected) {
        return data.length >= offset + expected.length
                && Arrays.equals(Arrays.copyOfRange(data, offset, offset + expected.length), bytes(expected));
    }

    private static byte[] bytes(int... values) {
        var bytes = new byte[values.length];
        for (int i = 0; i < values.length; i++) bytes[i] = (byte) values[i];
        return bytes;
    }

    /** The bare file name. It is quoted to the model, so it cannot end the quote. */
    private static String name(String name) {
        String bare = name == null ? "" : name.replaceAll("^.*[/\\\\]", "").replaceAll("[\\p{Cntrl}\"<>]", " ").strip();
        if (bare.isEmpty()) return "file";
        int length = bare.codePointCount(0, bare.length());
        return length <= MAX_NAME_LENGTH ? bare : bare.substring(0, bare.offsetByCodePoints(0, MAX_NAME_LENGTH));
    }
}
