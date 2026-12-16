package su.onno.error.http;

import com.example.host.HostController;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Requests under /api/ that no controller took answer the same problem as the API's controllers. */
class OnnoApiRoutingErrorsTest {

    private final WebApplicationContextRunner runner = new WebApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(
                    org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration.class,
                    org.springframework.boot.autoconfigure.http.HttpMessageConvertersAutoConfiguration.class,
                    org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration.class,
                    OnnoErrorAutoConfiguration.class))
            .withBean(HostController.class, HostController::new)
            .withPropertyValues("server.error.include-message=always", "server.error.include-stacktrace=always");

    @Test
    void unknownRouteUnsupportedMethodAndBodyTypeUnderApiAreProblems() {
        runner.run(context -> {
            MockMvc mvc = MockMvcBuilders.webAppContextSetup(context).build();
            mvc.perform(get("/api/nope"))
                    .andExpect(status().isNotFound())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.code").value("http_error"))
                    .andExpect(jsonPath("$.status").value(404))
                    .andExpect(jsonPath("$.instance").value(startsWith("urn:uuid:")))
                    .andExpect(jsonPath("$.trace").doesNotExist());
            mvc.perform(patch("/api/host/items"))
                    .andExpect(status().isMethodNotAllowed())
                    .andExpect(header().string("Allow", containsString("GET")))
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                    .andExpect(jsonPath("$.code").value("http_error"));
            mvc.perform(post("/api/host/items").contentType(MediaType.TEXT_PLAIN).content("x"))
                    .andExpect(status().isUnsupportedMediaType())
                    .andExpect(header().string("Accept", containsString("application/json")))
                    .andExpect(jsonPath("$.code").value("http_error"));
            // A matched API route keeps answering normally.
            mvc.perform(get("/api/host/items")).andExpect(status().isOk());
        });
    }

    @Test
    void leavesOtherPathsToSpring() {
        runner.run(context -> {
            MockMvc mvc = MockMvcBuilders.webAppContextSetup(context).build();
            var missing = mvc.perform(get("/web/nope")).andExpect(status().isNotFound()).andReturn().getResponse();
            assertThat(missing.getContentType()).isNull();
            var method = mvc.perform(patch("/web/items")).andExpect(status().isMethodNotAllowed())
                    .andReturn().getResponse();
            assertThat(method.getContentType()).isNull();
        });
    }

    @Test
    void answersApiRoutesEvenWithBootProblemDetailsWhichKeepsTheRest() {
        runner.withPropertyValues("spring.mvc.problemdetails.enabled=true").run(context -> {
            MockMvc mvc = MockMvcBuilders.webAppContextSetup(context).build();
            mvc.perform(get("/api/nope")).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("http_error"));
            mvc.perform(patch("/api/host/items")).andExpect(status().isMethodNotAllowed())
                    .andExpect(jsonPath("$.code").value("http_error"));
            // Outside /api/ the application's choice (Boot's problem) still answers.
            mvc.perform(get("/web/nope")).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.type").value("about:blank"))
                    .andExpect(jsonPath("$.code").doesNotExist());
        });
    }
}
