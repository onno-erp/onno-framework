package su.onno.web;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;

import java.io.IOException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class SpaIndexHtmlTest {

    @TempDir
    Path temp;

    @Test
    void injectsBasePathScriptWithoutAPlaceholder() throws IOException {
        var index = new SpaIndexHtml("/erp/", List.of(html("<html><head><title>App</title></head></html>")));

        assertThat(read(index.resource())).isEqualTo(
                "<html><head><script>window.__onnoBasePath = \"/erp\";</script><title>App</title></head></html>");
    }

    @Test
    void replacesTheLegacyPlaceholderToo() throws IOException {
        var index = new SpaIndexHtml("/ui", List.of(html(
                "<head lang=\"en\"><script>window.__onnoBasePath = \"__ONNO_BASE_PATH__\";</script></head>")));

        String served = read(index.resource());
        assertThat(served).doesNotContain(SpaIndexHtml.PLACEHOLDER);
        assertThat(served).isEqualTo("<head lang=\"en\"><script>window.__onnoBasePath = \"/ui\";</script>"
                + "<script>window.__onnoBasePath = \"/ui\";</script></head>");
    }

    @Test
    void escapesTheBasePathForAnInlineScript() throws IOException {
        var index = new SpaIndexHtml("/a\"</script><x>&'\\", List.of(html("<head></head>")));

        String served = read(index.resource());
        assertThat(served).isEqualTo("<head><script>window.__onnoBasePath = "
                + "\"/a\\u0022\\u003c/script\\u003e\\u003cx\\u003e\\u0026\\u0027\\u005c\";</script></head>");
        assertThat(served.indexOf("</script>")).isEqualTo(served.lastIndexOf("</script>"));
    }

    @Test
    void prefersTheApplicationBuildOverTheDefaultShell(@TempDir Path root) throws IOException {
        write(root.resolve("onno-app/index.html"), "<head><title>app</title></head>");
        write(root.resolve("static/ui/index.html"), "<head><title>shell</title></head>");
        write(root.resolve("only-shell/static/ui/index.html"), "<head><title>shell</title></head>");

        try (var loader = new URLClassLoader(new URL[]{root.toUri().toURL()}, null);
             var shellOnly = new URLClassLoader(new URL[]{root.resolve("only-shell").toUri().toURL()}, null)) {
            assertThat(read(new SpaIndexHtml("/", candidates(loader)).resource())).contains("<title>app</title>");
            assertThat(read(new SpaIndexHtml("/", candidates(shellOnly)).resource())).contains("<title>shell</title>");
        }
    }

    @Test
    void presentsTheConfiguredAppBeforeAnyScriptRuns() throws IOException {
        var properties = new UiProperties();
        properties.setLocale("ru");
        properties.getBranding().setAppName("Ёж & <Co>");
        properties.getBranding().setFaviconUrl("/ui/branding/favicon.svg");
        properties.getBranding().setAppIconUrl("/ui/branding/app.png");
        properties.getBranding().getLight().put("surface", "#fafafa");
        properties.getBranding().getDark().put("surface", "red}</style><script>");

        String served = read(new SpaIndexHtml(properties, List.of(html("<html lang=\"en\" class=\"x\"><head>"
                + "<link rel=\"icon\" href=\"/favicon.svg\"><link rel=\"apple-touch-icon\" href=\"/favicon.svg\">"
                + "<meta name=\"apple-mobile-web-app-title\" content=\"onno\"><title>onno</title></head></html>"))).resource());

        assertThat(served).startsWith("<html lang=\"ru\" class=\"x\">")
                .contains("<title>Ёж &amp; &lt;Co&gt;</title>", "<link rel=\"icon\" href=\"/ui/branding/favicon.svg\">",
                        "<link rel=\"apple-touch-icon\" href=\"/ui/branding/app.png\">",
                        "<link rel=\"manifest\" href=\"/manifest.webmanifest\">",
                        "<meta name=\"theme-color\" content=\"#fafafa\">", "html.dark{background:#16171a}")
                .doesNotContain("\"/favicon.svg\"", "<title>onno</title>", "content=\"onno\"", "red}");
    }

    @Test
    void keepsTheTagsAnApplicationWroteItself() throws IOException {
        String own = "<link rel=\"icon\" href=\"/own.ico\"><link rel=\"apple-touch-icon\" href=\"/own.png\">"
                + "<link rel=\"manifest\" href=\"/own.json\"><meta name=\"theme-color\" content=\"#123456\"><title>Own</title>";

        String served = read(new SpaIndexHtml(new UiProperties(), List.of(html("<head>" + own + "</head>"))).resource());

        assertThat(served).contains(own).doesNotContain("manifest.webmanifest", "app-icons");
    }

    @Test
    void charsetAndViewportComeBeforeWhatDependsOnThem() throws IOException {
        String served = read(new SpaIndexHtml(new UiProperties(), List.of(html("<head><title>x</title>"
                + "<meta charset=\"UTF-8\" /><meta name=\"viewport\" content=\"width=device-width\" /></head>"))).resource());

        assertThat(served).startsWith("<head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width\" /><script>")
                .containsOnlyOnce("charset=").containsOnlyOnce("viewport\"");
    }

    @Test
    void theVersionFollowsThePage() throws IOException {
        var properties = new UiProperties();
        var first = new SpaIndexHtml(properties, List.of(html("<head><script src=\"/assets/a-11111111.js\"></script></head>")));
        var same = new SpaIndexHtml(properties, List.of(html("<head><script src=\"/assets/a-11111111.js\"></script></head>")));
        var next = new SpaIndexHtml(properties, List.of(html("<head><script src=\"/assets/a-22222222.js\"></script></head>")));

        assertThat(first.version()).isEqualTo(same.version()).isNotEqualTo(next.version());
        assertThat(read(first.resource())).contains("window.__onnoShellVersion = \"" + first.version() + "\";");
    }

    @Test
    void noShellOnTheClasspathResolvesToNull() {
        assertThat(new SpaIndexHtml("/ui", List.of(new ClassPathResource("missing/index.html"))).resource())
                .isNull();
    }

    @Test
    void injectsAfterAHeadTagWithAttributes() {
        String markup = "<script>x</script>";
        assertThat(SpaIndexHtml.injectIntoHead("<html><head lang=\"en\" data-x=\"1\"><title>x</title></head></html>", markup))
                .isEqualTo("<html><head lang=\"en\" data-x=\"1\">" + markup + "<title>x</title></head></html>");
        assertThat(SpaIndexHtml.injectIntoHead("<HTML><HEAD><title>x</title></HEAD>", markup))
                .isEqualTo("<HTML><HEAD>" + markup + "<title>x</title></HEAD>");
        // <header> in the body is not a head tag; only the first real head receives the markup.
        assertThat(SpaIndexHtml.injectIntoHead("<head></head><body><header></header></body>", markup))
                .isEqualTo("<head>" + markup + "</head><body><header></header></body>");
        assertThat(SpaIndexHtml.injectIntoHead("<body></body>", markup)).isEqualTo("<body></body>");
    }

    private static List<Resource> candidates(ClassLoader loader) {
        return List.of(
                new ClassPathResource(SpaIndexHtml.APP_LOCATION + "index.html", loader),
                new ClassPathResource(SpaIndexHtml.DEFAULT_LOCATION + "index.html", loader));
    }

    private Resource html(String content) throws IOException {
        Path file = Files.createTempFile(temp, "index", ".html");
        Files.writeString(file, content);
        return new FileSystemResource(file);
    }

    private static String read(Resource resource) throws IOException {
        return new String(resource.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    }

    private static void write(Path file, String content) throws IOException {
        Files.createDirectories(file.getParent());
        Files.writeString(file, content);
    }
}
