package su.onno.web;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.MediaType.TEXT_HTML;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class UiResourceRoutingTest {

    private AnnotationConfigWebApplicationContext context;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        context.register(TestApplication.class);
        context.refresh();
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @AfterEach
    void tearDown() {
        context.close();
    }

    @Test
    void uiDeepLinkReturnsSpaShell() throws Exception {
        mvc.perform(get("/ui/documents/orders/123").accept(TEXT_HTML))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(TEXT_HTML));
    }

    @Test
    void exactUiMountReturnsSpaShell() throws Exception {
        mvc.perform(get("/ui").accept(TEXT_HTML))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(TEXT_HTML));
        mvc.perform(get("/ui/").accept(TEXT_HTML))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(TEXT_HTML));
    }

    @Test
    void uiPathWithoutHtmlAcceptDoesNotReturnSpaShell() throws Exception {
        mvc.perform(get("/ui/documents/orders/123"))
                .andExpect(status().isNotFound());
    }

    @Test
    void nonGetNavigationDoesNotReturnSpaShell() throws Exception {
        mvc.perform(post("/ui/documents/orders/123").accept(TEXT_HTML))
                .andExpect(status().isNotFound());
    }

    @Test
    void missingAssetReturnsNotFound() throws Exception {
        mvc.perform(get("/ui/missing-widget.js"))
                .andExpect(status().isNotFound());
    }

    @Test
    void unknownApiRouteReturnsNotFound() throws Exception {
        mvc.perform(get("/api/does-not-exist").accept(TEXT_HTML))
                .andExpect(status().isNotFound());
    }

    @Test
    void theManifestsIconsAreServed() throws Exception {
        mvc.perform(get("/app-icons/fixture.png"))
                .andExpect(status().isOk())
                .andExpect(content().contentType("image/png"))
                .andExpect(header().string("Cache-Control", "no-cache, private"))
                .andExpect(header().exists("ETag"));
        mvc.perform(get("/app-icons/missing.png")).andExpect(status().isNotFound());
    }

    @Test
    void aTimestampNeverValidatesTheShellOfAnEarlierDeployment() throws Exception {
        mvc.perform(get("/ui").accept(TEXT_HTML).header("If-Modified-Since", "Fri, 01 Jan 2100 00:00:00 GMT"))
                .andExpect(status().isOk());
    }

    @Test
    void manifestIsGeneratedForTheMount() throws Exception {
        mvc.perform(get("/manifest.webmanifest"))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/manifest+json"))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("\"start_url\":\"/ui\"")));
    }

    @Test
    void theShellIsNeverStored() throws Exception {
        for (String page : new String[]{"/ui", "/ui/documents/orders/123", "/ui/index.html"}) {
            var response = mvc.perform(get(page).accept(TEXT_HTML)).andReturn().getResponse();
            assertThat(response.getContentAsString()).contains("__onnoShellVersion");
            assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        }
    }

    @Test
    void bundledViteAssetLoads() throws Exception {
        mvc.perform(get("/assets/routing-test.css"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith("text/css"))
                .andExpect(content().string(".routing-test { color: green; }\n"));
    }

    @Test
    void applicationUiAssetLoads() throws Exception {
        mvc.perform(get("/assets/app-routing-test.css"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith("text/css"))
                .andExpect(content().string(".app-routing-test { color: blue; }\n"));
    }

    @Test
    void fingerprintedAssetIsImmutableInEveryEncoding() throws Exception {
        String url = "/assets/cached-AbCd1234.js";
        for (String[] variant : new String[][]{{"gzip, deflate, br", "br"}, {"gzip", "gzip"}, {"br;q=0, gzip;q=0.5", "gzip"}, {"identity", null}}) {
            var response = mvc.perform(get(url).header("Accept-Encoding", variant[0]))
                    .andExpect(status().isOk())
                    .andExpect(content().contentTypeCompatibleWith("text/javascript"))
                    .andReturn().getResponse();
            assertThat(response.getHeader("Content-Encoding")).isEqualTo(variant[1]);
            assertThat(response.getHeaders("Vary")).contains("Accept-Encoding");
            assertThat(response.getHeader("Cache-Control")).isEqualTo("max-age=31536000, private, immutable");
        }
    }

    @Test
    void assetWithoutAFingerprintIsNeverServedFromTheCacheUnchecked() throws Exception {
        var response = mvc.perform(get("/assets/routing-test.css")).andReturn().getResponse();
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-cache, private");
        // A jar's constant timestamp would answer 304 for a file the deployment changed.
        assertThat(response.getHeader("Last-Modified")).isNull();
        mvc.perform(get("/assets/routing-test.css").header("If-None-Match", response.getHeader("ETag")))
                .andExpect(status().isNotModified());
        mvc.perform(get("/assets/routing-test.css").header("If-None-Match", "\"another build\""))
                .andExpect(status().isOk());
    }

    @Test
    void missingFingerprintedAssetIsANotCacheable404() throws Exception {
        var response = mvc.perform(get("/assets/gone-AbCd1234.js")).andExpect(status().isNotFound()).andReturn().getResponse();
        assertThat(String.valueOf(response.getHeader("Cache-Control"))).doesNotContain("immutable");
    }

    @Test
    void consumerStaticResourceIsNotShadowed() throws Exception {
        mvc.perform(get("/consumer-static.txt"))
                .andExpect(status().isOk())
                .andExpect(content().string("consumer resource\n"));
    }

    @Test
    void resourceHandlerIsScopedToUiPath() {
        ResourceHandlerRegistry registry = new ResourceHandlerRegistry(context, context.getServletContext());

        new UiAutoConfiguration(new UiProperties()).addResourceHandlers(registry);

        assertThat(registry.hasMappingForPattern("/ui")).isTrue();
        assertThat(registry.hasMappingForPattern("/ui/**")).isTrue();
        assertThat(registry.hasMappingForPattern("/**")).isFalse();
    }

    @Configuration
    @EnableWebMvc
    static class TestApplication implements WebMvcConfigurer {

        private final UiRouting routing = new UiRouting(new UiProperties());

        @Override
        public void addResourceHandlers(ResourceHandlerRegistry registry) {
            routing.configuration.addResourceHandlers(registry);
            registry.addResourceHandler("/**")
                    .addResourceLocations("classpath:/META-INF/resources/", "classpath:/resources/",
                            "classpath:/static/", "classpath:/public/");
        }

        @Bean
        SpaIndexController spaIndexController() {
            return routing.configuration.spaIndexController();
        }
    }

    static final class UiRouting {
        private final UiAutoConfiguration configuration;

        private UiRouting(UiProperties properties) {
            this.configuration = new UiAutoConfiguration(properties);
        }
    }
}
