package su.onno.web;

import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.util.DigestUtils;
import org.springframework.web.servlet.resource.TransformedResource;
import org.springframework.web.util.HtmlUtils;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The SPA shell ({@code index.html}) with the configured base path baked in. The web client reads
 * {@code window.__onnoBasePath} to set its router basename and to build shareable deep links, so the
 * server injects {@code <script>window.__onnoBasePath = "…";</script>} right after the opening
 * {@code <head>} tag, giving the client its mount prefix synchronously, before React Router boots
 * and before any cold-loaded deep link is resolved. A legacy {@code "__ONNO_BASE_PATH__"} placeholder
 * in the document is replaced with the same value.
 *
 * <p>The shell is the application's own UI build at {@code classpath:/onno-app/index.html} when one is
 * on the classpath, otherwise the default shell bundled with the starter at
 * {@code classpath:/static/ui/index.html}.
 *
 * <p>Built once at startup and shared by {@link SpaIndexController} (the {@code /} route) and
 * {@link SpaResourceResolver} (the HTML-navigation deep-link fallback) so both serve an
 * identically-prefixed shell.
 */
class SpaIndexHtml {

    /** The token an {@code index.html} may carry for the server to replace. Mirrors {@code base-path.ts}. */
    static final String PLACEHOLDER = "__ONNO_BASE_PATH__";

    /** Classpath directory of an application's own UI build; served in place of the default shell. */
    static final String APP_LOCATION = "onno-app/";

    /** Classpath directory of the default shell bundled with the starter. */
    static final String DEFAULT_LOCATION = "static/ui/";

    /** The opening {@code <head>} tag, with or without attributes ({@code <head lang="en">}). */
    private static final Pattern HEAD_OPEN = Pattern.compile("<head\\b[^>]*>", Pattern.CASE_INSENSITIVE);

    private static final Pattern HTML_OPEN = Pattern.compile("<html\\b([^>]*)>", Pattern.CASE_INSENSITIVE);
    private static final Pattern LANG = Pattern.compile("\\slang\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern TITLE = Pattern.compile("<title\\b[^>]*>.*?</title>", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern LINK_OR_META = Pattern.compile("\\s*<(?:link|meta)\\b[^>]*>", Pattern.CASE_INSENSITIVE);

    /** The bundled stylesheet's phone page and canvas, for the moment before it loads. */
    private static final String LIGHT_PAGE = "#ffffff";
    private static final String DARK_PAGE = "#16171a";
    private static final String LIGHT_CANVAS = "#f5f6f7";
    private static final String DARK_CANVAS = "#0f1012";

    private final String basePath;
    private final Resource resource;
    private final String version;

    SpaIndexHtml(String configuredPath) {
        this(configuredPath, bundled());
    }

    /** The shell of a running application: with its mount, branding and locale already in the page. */
    SpaIndexHtml(UiProperties properties) {
        this(properties, bundled());
    }

    SpaIndexHtml(UiProperties properties, List<? extends Resource> candidates) {
        this(properties.getPath(), candidates, properties);
    }

    private static List<Resource> bundled() {
        return List.of(new ClassPathResource(APP_LOCATION + "index.html"),
                new ClassPathResource(DEFAULT_LOCATION + "index.html"));
    }

    /** Uses the first existing resource of {@code candidates} as the shell source. */
    SpaIndexHtml(String configuredPath, List<? extends Resource> candidates) {
        this(configuredPath, candidates, null);
    }

    private SpaIndexHtml(String configuredPath, List<? extends Resource> candidates, UiProperties properties) {
        this.basePath = normalize(configuredPath);
        Resource source = candidates.stream().filter(Resource::exists).findFirst().orElse(null);
        if (source == null) {
            this.resource = null;
            this.version = null;
            return;
        }
        String html;
        try {
            html = inject(this.basePath, source.getContentAsString(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read " + source.getDescription(), e);
        }
        if (properties == null) {
            this.version = null;
        } else {
            html = present(html, properties);
            // Everything a page loads is named in it by content hash, so the page identifies the build.
            this.version = DigestUtils.md5DigestAsHex(html.getBytes(StandardCharsets.UTF_8)).substring(0, 12);
            html = injectIntoHead(html, "<script>window.__onnoShellVersion = " + jsStringLiteral(version) + ";</script>");
            html = leadingMetas(html);
        }
        HttpHeaders headers = new HttpHeaders();
        // A cached page would ask for files the next deployment removes.
        headers.setCacheControl("no-store");
        this.resource = new ResourceWithHeaders(
                new TransformedResource(source, html.getBytes(StandardCharsets.UTF_8)), "index.html", headers);
    }

    /**
     * Identifies the page served, the same on every node of one deployment; {@code null} without a
     * shell. A client whose page carries another version is running an older (or newer) build.
     */
    String version() {
        return version;
    }

    /** The normalized base path: a leading slash and no trailing slash, or {@code "/"} for the root. */
    String basePath() {
        return basePath;
    }

    /**
     * The injected shell, or {@code null} when no shell is on the classpath (e.g. plain unit tests),
     * in which case navigation requests resolve to {@code 404}.
     */
    Resource resource() {
        return resource;
    }

    private static String inject(String basePath, String html) {
        String literal = jsStringLiteral(basePath);
        // Replace only the quoted token so nothing else containing the bare text is touched.
        String injected = html.replace('"' + PLACEHOLDER + '"', literal);
        return injectIntoHead(injected, "<script>window.__onnoBasePath = " + literal + ";</script>");
    }

    /**
     * Puts into the page what a browser reads before any script runs: language, title, icons, the
     * manifest, and the colours of the first paint. Tags the application wrote itself stay, except the
     * title and icon that {@code onno.ui.branding} replaces in the running client anyway.
     */
    private String present(String html, UiProperties properties) {
        UiProperties.Branding branding = properties.getBranding();
        StringBuilder add = new StringBuilder();

        if (hasText(properties.getLocale())) html = withLanguage(html, properties.getLocale());
        if (hasText(branding.getAppName())) {
            String name = HtmlUtils.htmlEscape(branding.getAppName());
            html = TITLE.matcher(html).replaceFirst("");
            html = without(html, tag -> tag.contains("apple-mobile-web-app-title"));
            add.append("<title>").append(name).append("</title>")
                    .append("<meta name=\"apple-mobile-web-app-title\" content=\"").append(name).append("\">");
        }
        if (hasText(branding.getFaviconUrl())) {
            html = without(html, tag -> tag.matches("(?s).*rel\\s*=\\s*[\"']?(?:shortcut )?icon\\b.*"));
            add.append("<link rel=\"icon\" href=\"").append(HtmlUtils.htmlEscape(branding.getFaviconUrl())).append("\">");
        }
        // iOS ignores an SVG here and shows a screenshot of the page instead.
        html = without(html, tag -> tag.contains("apple-touch-icon") && tag.contains(".svg"));
        if (!html.contains("apple-touch-icon")) {
            String icon = hasText(branding.getAppIconUrl()) ? branding.getAppIconUrl()
                    // A branded app must not install under onno's mark; iOS draws the name's initial.
                    : hasText(branding.getFaviconUrl()) ? null : "/app-icons/apple-touch-180.png";
            if (icon != null) {
                add.append("<link rel=\"apple-touch-icon\" href=\"").append(HtmlUtils.htmlEscape(icon)).append("\">");
            }
        }
        if (!html.matches("(?s).*<link\\b[^>]*\\brel\\s*=\\s*[\"']?manifest\\b.*")) {
            add.append("<link rel=\"manifest\" href=\"/manifest.webmanifest\">");
        }
        if (!html.contains("theme-color")) add.append(firstPaint(branding));
        return injectIntoHead(html, add.toString());
    }

    /**
     * Moves the charset and viewport tags in front of everything injected: a browser looks for the
     * charset in the first 1024 bytes only, and a phone counts as 980 px wide until it has read the
     * viewport, which would give the first paint the desktop's colours.
     */
    private static String leadingMetas(String html) {
        StringBuilder metas = new StringBuilder("<meta charset=\"UTF-8\">");
        Matcher tags = LINK_OR_META.matcher(html);
        while (tags.find()) {
            if (isViewport(tags.group().toLowerCase(Locale.ROOT))) metas.append(tags.group().trim());
        }
        return injectIntoHead(without(html, tag -> tag.contains("charset=") && !tag.contains("http-equiv") || isViewport(tag)),
                metas.toString());
    }

    private static boolean isViewport(String tag) {
        return tag.matches("(?s).*name\\s*=\\s*[\"']?viewport\\b.*");
    }

    /**
     * The saved theme's class and background before the stylesheet and the app arrive, so a dark app
     * does not open white. The client keeps {@code theme-color} up to date from then on. Where a content
     * security policy refuses inline code, the page only loses this.
     */
    private static String firstPaint(UiProperties.Branding branding) {
        String light = hexColor(branding.getLight().get("surface"), LIGHT_PAGE);
        String dark = hexColor(branding.getDark().get("surface"), DARK_PAGE);
        String lightCanvas = hexColor(branding.getLight().get("page"), LIGHT_CANVAS);
        String darkCanvas = hexColor(branding.getDark().get("page"), DARK_CANVAS);
        return "<meta name=\"theme-color\" content=\"" + light + "\">"
                + "<style>html{background:" + light + "}html.dark{background:" + dark + "}"
                + "@media(min-width:768px){html{background:" + lightCanvas + "}html.dark{background:" + darkCanvas + "}}</style>"
                + "<script>(function(){var s;try{s=localStorage.getItem(\"onno-ui-theme\")}catch(e){}"
                + "var d=s===\"dark\"||s===\"system\"&&matchMedia(\"(prefers-color-scheme: dark)\").matches;"
                + "document.documentElement.classList.add(d?\"dark\":\"light\");"
                + "var w=matchMedia(\"(min-width: 768px)\").matches;"
                + "document.querySelector(\"meta[name=theme-color]\").content="
                + "d?(w?\"" + darkCanvas + "\":\"" + dark + "\"):(w?\"" + lightCanvas + "\":\"" + light + "\")})()</script>";
    }

    private static String withLanguage(String html, String locale) {
        Matcher open = HTML_OPEN.matcher(html);
        if (!open.find()) return html;
        String attributes = LANG.matcher(open.group(1)).replaceAll("");
        return html.substring(0, open.start()) + "<html lang=\"" + HtmlUtils.htmlEscape(locale.replace('_', '-')) + "\""
                + attributes + ">" + html.substring(open.end());
    }

    private static String without(String html, Predicate<String> tag) {
        return LINK_OR_META.matcher(html).replaceAll(match ->
                tag.test(match.group().toLowerCase(Locale.ROOT)) ? "" : Matcher.quoteReplacement(match.group()));
    }

    static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    /** {@code value} when it is a hex colour, else {@code fallback}: it is written into CSS and script. */
    static String hexColor(String value, String fallback) {
        return value != null && value.trim().matches("#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})") ? value.trim() : fallback;
    }

    /**
     * Inserts {@code markup} right after the first opening {@code <head>} tag, whatever attributes it
     * carries. A document without a head is returned unchanged.
     */
    static String injectIntoHead(String html, String markup) {
        if (markup.isEmpty()) return html;
        Matcher head = HEAD_OPEN.matcher(html);
        if (!head.find()) return html;
        return html.substring(0, head.end()) + markup + html.substring(head.end());
    }

    /**
     * A double-quoted JavaScript string literal safe to embed in an inline {@code <script>}: quotes,
     * backslashes, control characters, line separators and the HTML-significant {@code < > & '} are
     * written as {@code \}{@code uXXXX} escapes, so the value can neither end the string nor the script.
     */
    static String jsStringLiteral(String value) {
        StringBuilder out = new StringBuilder(value.length() + 2).append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < 0x20 || c == '"' || c == '\\' || c == '<' || c == '>' || c == '&' || c == '\''
                    || c == ' ' || c == ' ') {
                out.append(String.format("\\u%04x", (int) c));
            } else {
                out.append(c);
            }
        }
        return out.append('"').toString();
    }

    /** Leading slash, no trailing slash; {@code null}/blank/{@code "/"} all collapse to {@code "/"}. */
    static String normalize(String path) {
        if (path == null || path.isBlank()) {
            return "/";
        }
        String p = path.trim();
        if (!p.startsWith("/")) {
            p = "/" + p;
        }
        while (p.length() > 1 && p.endsWith("/")) {
            p = p.substring(0, p.length() - 1);
        }
        return p;
    }
}
