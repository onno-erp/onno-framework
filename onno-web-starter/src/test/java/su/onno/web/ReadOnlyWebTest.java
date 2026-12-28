package su.onno.web;

import su.onno.access.WebMutation;
import su.onno.service.WebProperties;
import su.onno.web.openinlist.OpenInListTestApp;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.security.Principal;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@SpringBootTest(classes = OpenInListTestApp.class, properties = {
        "spring.datasource.url=jdbc:h2:mem:read_only_web;DB_CLOSE_DELAY=-1",
        "spring.datasource.username=sa",
        "onno.scan-packages=su.onno.web.openinlist.model",
        "onno.web.read-only=true"
})
@Import(ReadOnlyWebTest.Callback.class)
class ReadOnlyWebTest {
    @RestController
    static class Callback {
        @WebMutation(true)
        @GetMapping("/test/callback")
        public void callback() {
            throw new AssertionError("A state-changing callback ran in read-only mode");
        }
    }

    private static final Principal WRITER = UsernamePasswordAuthenticationToken.authenticated(
            "writer@ol.test", "n/a", List.of(new SimpleGrantedAuthority("ROLE_WRITER")));
    private static final String TAGS = "/api/tags/catalogs/OlNotes";

    @Autowired WebProperties properties;
    private MockMvc mvc;

    @BeforeEach
    void setUp(@Autowired WebApplicationContext context) {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void rejectsMutationsBeforeBindingOrCallingTheHandler() throws Exception {
        UUID id = UUID.randomUUID();
        for (var request : List.of(get("/test/callback"), put("/api/settings"), post("/api/media"),
                post("/api/period-close/close"), post("/api/catalogs/OlNotes"),
                post("/api/comments/catalogs/OlNotes/" + id), delete("/api/comments/" + id),
                post(TAGS + "/" + id + "/" + id), delete(TAGS + "/" + id + "/" + id),
                post("/api/processes/example"), post("/api/processes/" + id + "/cancel"),
                post("/api/processes/" + id + "/migrate"), post("/api/tasks/" + id + "/claim"),
                post("/api/tasks/" + id + "/delegate"), post("/api/tasks/" + id + "/complete"),
                post("/api/notifications/read-all"), post("/api/notifications/" + id + "/read"),
                post("/api/ref-options/recent"))) {
            denied(request);
        }
    }

    @Test
    void listPermissionsAndDraftRoutesFollowApplicationMode() throws Exception {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        try {
            for (boolean readOnly : List.of(true, false)) {
                properties.setReadOnly(readOnly);
                for (String route : List.of("catalogs/OlNotes", "documents/OlTasks")) {
                    String path = "/api/ui/view/" + route;
                    var response = mvc.perform(get(path).principal(WRITER)).andReturn().getResponse();
                    assertThat(response.getStatus()).isEqualTo(200);
                    var list = mapper.readTree(response.getContentAsString()).required("list");
                    assertThat(list.required("canWrite").booleanValue()).isEqualTo(!readOnly);
                    if (readOnly) {
                        assertThat(list.path("newUrl").asText("")).isEmpty();
                        denied(get(path + "/new"));
                        denied(get(path + "/" + UUID.randomUUID() + "/duplicate"));
                    } else {
                        assertThat(list.required("newUrl").asText()).isEqualTo("onno://" + route + "/new");
                        var draft = mvc.perform(get(path + "/new").principal(WRITER)).andReturn().getResponse();
                        assertThat(draft.getStatus()).isEqualTo(200);
                        assertThat(mapper.readTree(draft.getContentAsString()).requiredAt("/form/readOnly")
                                .booleanValue()).isFalse();
                    }
                }
            }
        } finally {
            properties.setReadOnly(true);
        }
    }

    @Test
    void writableModeCanDuplicateExistingRecords(
            @Autowired su.onno.service.CatalogCommandService catalogs,
            @Autowired su.onno.service.CatalogQueryService catalogQuery,
            @Autowired su.onno.service.DocumentCommandService documents,
            @Autowired su.onno.service.DocumentQueryService documentQuery) throws Exception {
        var subject = su.onno.access.AccessSubject.system();
        try {
            properties.setReadOnly(false);
            var note = catalogs.create(catalogQuery.require("OlNotes"),
                    new java.util.LinkedHashMap<>(java.util.Map.of("description", "Original")), subject);
            var task = documents.create(documentQuery.require("OlTasks"), new java.util.LinkedHashMap<>(), subject);
            for (String route : List.of("catalogs/OlNotes/" + note.get("_id"), "documents/OlTasks/" + task.get("_id"))) {
                String url = "/api/ui/view/" + route + "/duplicate";
                properties.setReadOnly(false);
                var draft = mvc.perform(get(url).principal(WRITER)).andReturn().getResponse();
                assertThat(draft.getStatus()).as(route).isEqualTo(200);
                properties.setReadOnly(true);
                denied(get(url));
            }
        } finally {
            properties.setReadOnly(true);
        }
    }

    @Test
    void presenceStillWorksInBothModes() throws Exception {
        try {
            for (boolean readOnly : List.of(true, false)) {
                properties.setReadOnly(readOnly);
                for (String action : List.of("enter", "heartbeat", "leave")) {
                    var response = mvc.perform(post("/api/presence").principal(WRITER)
                            .contentType("application/json")
                            .content("{\"path\":\"/home\",\"action\":\"" + action + "\"}"))
                            .andReturn().getResponse();
                    assertThat(response.getStatus()).as(action).isEqualTo(200);
                }
            }
        } finally {
            properties.setReadOnly(true);
        }
    }

    @Test
    void searchStillWorksAndOnlyWritableModePersistsTheTag() throws Exception {
        var search = mvc.perform(post("/api/ref-options/search").principal(WRITER)
                .contentType("application/json").content("{\"targetName\":\"OlNotes\"}")).andReturn();
        assertThat(search.getResponse().getStatus()).isEqualTo(200);
        String tag = "{\"name\":\"Urgent\",\"color\":\"#abcdef\"}";
        denied(post(TAGS).contentType("application/json").content(tag));
        assertThat(library()).doesNotContain("Urgent");
        properties.setReadOnly(false);
        try {
            var saved = mvc.perform(post(TAGS).principal(WRITER).contentType("application/json").content(tag))
                    .andReturn();
            assertThat(saved.getResponse().getStatus()).isEqualTo(200);
        } finally {
            properties.setReadOnly(true);
        }
        assertThat(library()).contains("Urgent");
    }

    private String library() throws Exception {
        var result = mvc.perform(get(TAGS).principal(WRITER)).andReturn();
        assertThat(result.getResponse().getStatus()).isEqualTo(200);
        return result.getResponse().getContentAsString();
    }

    private void denied(MockHttpServletRequestBuilder request) throws Exception {
        var result = mvc.perform(request.principal(WRITER)).andReturn();
        assertThat(result.getResponse().getStatus()).as(result.getRequest().getRequestURI()).isEqualTo(403);
        assertThat(result.getResponse().getContentAsString()).contains("read-only mode");
    }
}
