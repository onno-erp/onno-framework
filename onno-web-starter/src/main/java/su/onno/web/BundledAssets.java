package su.onno.web;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.web.servlet.resource.AbstractResourceResolver;
import org.springframework.web.servlet.resource.ResourceResolverChain;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Serves the UI bundle's {@code /assets/**}: the smallest precompressed variant the client accepts,
 * with cache headers. Only files whose names Vite fingerprinted are
 * immutable: the build lists them in {@value #LIST} (see {@code onno-ui/vite-preset.js}), because a
 * name alone does not tell {@code index-B9Jb9Dft.js} from an app's own {@code report-20261201.pdf}.
 * Anything else keeps the handler's {@code no-cache}.
 *
 * <p>The cache is {@code private}: Spring Security may set the CSRF cookie on an asset response, and
 * a shared cache must not hand one user's cookie to another.
 */
class BundledAssets extends AbstractResourceResolver {

    /** One fingerprinted file name per line, relative to {@code assets/}, at the bundle's root. */
    static final String LIST = "fingerprinted-assets.txt";

    private static final String IMMUTABLE =
            CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable().getHeaderValue();

    /**
     * The encodings the build writes beside each text asset, smallest first. Spring's own resolver
     * follows the client's order, and browsers list gzip before br.
     */
    private static final Map<String, String> ENCODED = new LinkedHashMap<>();

    static {
        ENCODED.put("br", ".br");
        ENCODED.put("gzip", ".gz");
    }

    private final Set<String> fingerprinted = new HashSet<>();

    BundledAssets(String... bundleLocations) {
        for (String location : bundleLocations) {
            Resource list = new ClassPathResource(location + LIST);
            if (!list.exists()) continue;
            try {
                list.getContentAsString(StandardCharsets.UTF_8).lines()
                        .filter(line -> !line.isBlank())
                        .forEach(fingerprinted::add);
            } catch (IOException e) {
                throw new UncheckedIOException("Cannot read " + location + LIST, e);
            }
        }
    }

    @Override
    protected Resource resolveResourceInternal(HttpServletRequest request, String requestPath,
                                               List<? extends Resource> locations,
                                               ResourceResolverChain chain) {
        Resource resource = chain.resolveResource(request, requestPath, locations);
        if (resource == null) return null;
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.VARY, HttpHeaders.ACCEPT_ENCODING);
        if (fingerprinted.contains(requestPath)) headers.set(HttpHeaders.CACHE_CONTROL, IMMUTABLE);
        Resource body = resource;
        for (var coding : ENCODED.entrySet()) {
            if (!accepts(request, coding.getKey())) continue;
            Resource encoded = createRelative(resource, resource.getFilename() + coding.getValue());
            if (encoded == null || !encoded.exists()) continue;
            headers.set(HttpHeaders.CONTENT_ENCODING, coding.getKey());
            body = encoded;
            break;
        }
        return new ResourceWithHeaders(body, resource.getFilename(), headers);
    }

    private static Resource createRelative(Resource resource, String name) {
        try {
            return resource.createRelative(name);
        } catch (IOException e) {
            return null; // Served unencoded.
        }
    }

    /** Whether the client named {@code coding} in Accept-Encoding without refusing it ({@code q=0}). */
    private static boolean accepts(HttpServletRequest request, String coding) {
        String header = request == null ? null : request.getHeader(HttpHeaders.ACCEPT_ENCODING);
        if (header == null) return false;
        for (String part : header.toLowerCase(Locale.ROOT).split(",")) {
            String[] tokens = part.trim().split("\\s*;\\s*q\\s*=\\s*", 2);
            if (tokens[0].equals(coding)) return tokens.length == 1 || !tokens[1].matches("0(\\.0*)?");
        }
        return false;
    }

    @Override
    protected String resolveUrlPathInternal(String resourceUrlPath, List<? extends Resource> locations,
                                            ResourceResolverChain chain) {
        return chain.resolveUrlPath(resourceUrlPath, locations);
    }
}
