package su.onno.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The web app manifest: what an installed app is called, looks like and opens. It is generated from
 * {@code onno.ui.branding} and {@code onno.ui.path}, unless the application's own UI build ships a
 * {@code manifest.webmanifest}.
 */
class AppManifest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String DEFAULT_BACKGROUND = "#ffffff";
    private static final String STOCK = """
            {"name": "onno", "short_name": "onno", "scope": "/", "start_url": "/", "display": "standalone",
             "background_color": "#ffffff", "theme_color": "#ffffff",
             "icons": [{"src": "/favicon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any maskable"}]}
            """;

    private final byte[] body;

    AppManifest(UiProperties.Branding branding, String basePath) {
        this(branding, basePath, new ClassPathResource(SpaIndexHtml.APP_LOCATION + "manifest.webmanifest"));
    }

    AppManifest(UiProperties.Branding branding, String basePath, Resource shipped) {
        try {
            byte[] own = shipped.exists() ? shipped.getContentAsByteArray() : null;
            this.body = own != null && !isStock(own) ? own : JSON.writeValueAsBytes(generate(branding, basePath));
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot build the web app manifest", e);
        }
    }

    byte[] body() {
        return body;
    }

    /**
     * Whether this is the fixed manifest that builds up to 5.0.0-alpha.14 copied into every application:
     * the application never wrote it, so it must not hide the generated one.
     */
    private static boolean isStock(byte[] manifest) throws IOException {
        return JSON.readTree(STOCK).equals(JSON.readTree(manifest));
    }

    private static Map<String, Object> generate(UiProperties.Branding branding, String basePath) {
        String name = SpaIndexHtml.hasText(branding.getAppName()) ? branding.getAppName() : "onno";
        String background = SpaIndexHtml.hexColor(branding.getLight().get("surface"), DEFAULT_BACKGROUND);
        Map<String, Object> manifest = new LinkedHashMap<>();
        // Browsers tell installed apps apart by id. It must never change, whatever the mount or name.
        manifest.put("id", "/");
        manifest.put("name", name);
        manifest.put("short_name", name);
        manifest.put("start_url", basePath);
        // Not the mount: sign-in redirects and downloads live outside it and must stay in the app.
        manifest.put("scope", "/");
        manifest.put("display", "standalone");
        manifest.put("background_color", background);
        manifest.put("theme_color", background);
        manifest.put("icons", icons(branding));
        return manifest;
    }

    private static List<Map<String, String>> icons(UiProperties.Branding branding) {
        if (SpaIndexHtml.hasText(branding.getAppIconUrl())) {
            String url = branding.getAppIconUrl();
            return List.of(icon(url, "512x512", "any"), icon(url, "512x512", "maskable"));
        }
        if (SpaIndexHtml.hasText(branding.getFaviconUrl())) {
            // The app's own mark, if a plain one, rather than another product's.
            return List.of(icon(branding.getFaviconUrl(), "any", "any"));
        }
        return List.of(
                icon("/app-icons/icon-192.png", "192x192", "any"),
                icon("/app-icons/icon-512.png", "512x512", "any"),
                icon("/app-icons/maskable-512.png", "512x512", "maskable"));
    }

    private static Map<String, String> icon(String src, String sizes, String purpose) {
        Map<String, String> icon = new LinkedHashMap<>();
        icon.put("src", src);
        icon.put("sizes", sizes);
        String path = src.toLowerCase(Locale.ROOT).replaceFirst("[?#].*$", "");
        if (path.endsWith(".png")) icon.put("type", "image/png");
        else if (path.endsWith(".svg")) icon.put("type", "image/svg+xml");
        icon.put("purpose", purpose);
        return icon;
    }
}
