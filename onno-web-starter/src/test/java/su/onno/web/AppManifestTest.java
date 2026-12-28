package su.onno.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

class AppManifestTest {

    private static final Resource NONE = new ClassPathResource("missing.webmanifest");

    private static JsonNode manifest(UiProperties.Branding branding, Resource shipped) throws IOException {
        return new ObjectMapper().readTree(new AppManifest(branding, "/erp", shipped).body());
    }

    @Test
    void describesTheBrandedAppWithoutChangingItsIdentity() throws IOException {
        var branding = new UiProperties.Branding();
        branding.setAppName("Books");
        branding.setAppIconUrl("/ui/branding/app.png?v=2");
        branding.getLight().put("surface", "#fafafa");

        JsonNode json = manifest(branding, NONE);

        assertThat(json.path("id").asText()).isEqualTo("/");
        assertThat(json.path("name").asText()).isEqualTo("Books");
        assertThat(json.path("start_url").asText()).isEqualTo("/erp");
        assertThat(json.path("background_color").asText()).isEqualTo("#fafafa");
        assertThat(json.at("/icons/0/type").asText()).isEqualTo("image/png");
        assertThat(json.at("/icons/1/purpose").asText()).isEqualTo("maskable");
    }

    @Test
    void aBrandedAppWithoutAnAppIconNeverInstallsUnderOnnosMark() throws IOException {
        var branding = new UiProperties.Branding();
        branding.setFaviconUrl("/ui/branding/favicon.svg");

        assertThat(manifest(branding, NONE).path("icons")).hasSize(1)
                .allSatisfy(icon -> assertThat(icon.path("src").asText()).isEqualTo("/ui/branding/favicon.svg"));
        assertThat(manifest(new UiProperties.Branding(), NONE).at("/icons/0/src").asText())
                .isEqualTo("/app-icons/icon-192.png");
    }

    @Test
    void theApplicationsOwnManifestWinsButTheOldStockCopyDoesNot() throws IOException {
        assertThat(manifest(new UiProperties.Branding(), json("{\"name\": \"Own\"}")).path("name").asText())
                .isEqualTo("Own");
        String stock = """
                {"name": "onno", "short_name": "onno", "scope": "/", "start_url": "/", "display": "standalone",
                 "background_color": "#ffffff", "theme_color": "#ffffff", "icons": [{"src": "/favicon.svg",
                 "sizes": "any", "type": "image/svg+xml", "purpose": "any maskable"}]}""";
        assertThat(manifest(new UiProperties.Branding(), json(stock)).path("start_url").asText()).isEqualTo("/erp");
        String edited = stock.replace("\"scope\"", "\"lang\": \"de\", \"scope\"");
        assertThat(manifest(new UiProperties.Branding(), json(edited)).path("lang").asText()).isEqualTo("de");
    }

    private static Resource json(String body) {
        return new ByteArrayResource(body.getBytes(StandardCharsets.UTF_8));
    }
}
