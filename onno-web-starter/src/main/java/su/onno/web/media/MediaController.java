package su.onno.web.media;

import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.util.UUID;
import su.onno.access.AccessSubject;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

/**
 * The framework's binary ingestion endpoint. {@code POST /api/media} streams an uploaded file to the
 * configured {@link MediaStorage} and returns a {@link StoredMedia} reference; callers persist its
 * {@code url} into a {@code file}/{@code image} attribute instead of base64-ing bytes through the
 * generic catalog API. {@code GET /api/media/{key}} serves the bytes back for storage backends that
 * the framework streams. Uploads require a persisted owner and write access; reads recheck its
 * current read access. Custom HTTP upload backends must implement {@link MediaStorage#load}.
 */
@RestController
@RequestMapping("/api/media")
public class MediaController {

    private static final String X_CONTENT_TYPE_OPTIONS = "X-Content-Type-Options";
    private static final Set<String> SAFE_INLINE_CONTENT_TYPES = Set.of(
            "audio/ogg",
            "audio/mpeg",
            "audio/mp4",
            "audio/webm",
            "audio/wav",
            "audio/x-wav",
            "audio/aac",
            "audio/flac",
            "image/avif",
            "image/gif",
            "image/jpeg",
            "image/png",
            "image/webp");

    private final MediaStorage storage;
    private final MediaProperties properties;
    private final MediaAccessService access;

    public MediaController(MediaStorage storage, MediaProperties properties, MediaAccessService access) {
        this.storage = storage;
        this.properties = properties;
        this.access = access;
    }

    /** Lets clients reject oversized selections before sending a multipart request. */
    @GetMapping("/limits")
    public java.util.Map<String, Long> limits() {
        return java.util.Map.of("maxFileSize", properties.getMaxFileSize().toBytes());
    }

    @PostMapping
    public StoredMedia upload(@RequestParam("file") MultipartFile file,
            @RequestParam("ownerKind") String ownerKind, @RequestParam("ownerName") String ownerName,
            @RequestParam("ownerId") UUID ownerId, AccessSubject subject, Principal principal) {
        MediaOwner owner = new MediaOwner(ownerKind, ownerName, ownerId);
        access.requireUpload(owner, subject, principal);
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No file provided");
        }
        String contentType = normalizeContentType(file.getContentType());
        requireAllowed(contentType);
        try (var content = file.getInputStream()) {
            StoredMedia stored = storage.store(content, sanitizeFilename(file.getOriginalFilename()), contentType, file.getSize());
            access.bind(stored.key(), owner);
            // HTTP uploads always go back through this ACL boundary, including custom backends.
            String url = properties.getPublicBasePath().replaceAll("/$", "") + "/" + stored.key();
            return new StoredMedia(stored.key(), url, stored.contentType(), stored.size(), stored.filename());
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Could not store upload", e);
        }
    }

    @GetMapping("/{*key}")
    public ResponseEntity<Resource> serve(@PathVariable String key, AccessSubject subject, Principal principal) {
        // {*key} captures with a leading slash; storage keys have none.
        String normalized = key.startsWith("/") ? key.substring(1) : key;
        access.requireRead(normalized, subject, principal);
        Optional<LoadedMedia> loaded = storage.load(normalized);
        if (loaded.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        LoadedMedia media = loaded.get();
        MediaType contentType = servedContentType(media.contentType());
        ResponseEntity.BodyBuilder builder = ResponseEntity.ok()
                .contentType(contentType)
                .header(X_CONTENT_TYPE_OPTIONS, "nosniff")
                // Permissions may change, and another user may sign in on this browser.
                .cacheControl(CacheControl.noStore());
        if (media.size() >= 0) {
            builder.contentLength(media.size());
        }
        boolean inline = SAFE_INLINE_CONTENT_TYPES.contains(normalizeContentType(contentType.toString()));
        ContentDisposition.Builder disposition = inline ? ContentDisposition.inline() : ContentDisposition.attachment();
        if (media.filename() != null && !media.filename().isBlank()) {
            // RFC 6266/5987: an ASCII-safe filename plus filename*=UTF-8''… with quotes, control
            // characters and non-ASCII escaped, so an uploaded name can never break out of the header.
            disposition.filename(media.filename(), StandardCharsets.UTF_8);
        }
        builder.header(HttpHeaders.CONTENT_DISPOSITION, disposition.build().toString());
        return builder.body(media.resource());
    }

    /** The stored content type, or {@code application/octet-stream} when a storage returns an unparseable one. */
    private static MediaType servedContentType(String stored) {
        if (stored == null || stored.isBlank()) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
        try {
            return MediaType.parseMediaType(stored);
        } catch (InvalidMediaTypeException e) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
    }

    /** Reduce a raw client content type to its bare {@code type/subtype}, lower-cased. */
    private static String normalizeContentType(String raw) {
        if (raw == null || raw.isBlank()) {
            return "application/octet-stream";
        }
        int semi = raw.indexOf(';');
        return (semi >= 0 ? raw.substring(0, semi) : raw).trim().toLowerCase(Locale.ROOT);
    }

    private void requireAllowed(String contentType) {
        List<String> allowed = properties.getAllowedContentTypes();
        if (allowed == null || allowed.isEmpty()) {
            return; // empty allow-list = accept anything
        }
        for (String pattern : allowed) {
            if (matches(pattern.trim().toLowerCase(Locale.ROOT), contentType)) {
                return;
            }
        }
        throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                "Content type not allowed: " + contentType);
    }

    /** Exact match, or a wildcard-subtype pattern like {@code image/*}. */
    private static boolean matches(String pattern, String contentType) {
        if (pattern.equals(contentType) || pattern.equals("*/*")) {
            return true;
        }
        if (pattern.endsWith("/*")) {
            String prefix = pattern.substring(0, pattern.length() - 1); // keep trailing slash
            return contentType.startsWith(prefix);
        }
        return false;
    }

    /** Keep just the leaf name (clients sometimes send a full path) and strip control characters. */
    private static String sanitizeFilename(String original) {
        if (original == null) {
            return null;
        }
        String leaf = StringUtils.getFilename(original.replace('\\', '/'));
        if (leaf == null) {
            return null;
        }
        return leaf.replaceAll("[\\p{Cntrl}]", "").trim();
    }
}
