package su.onno.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import su.onno.error.NotFoundException;
import su.onno.validation.ValidationException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class OnnoExceptionHandlerTest {
    private final org.springframework.test.web.servlet.MockMvc mvc = MockMvcBuilders
            .standaloneSetup(new Endpoints()).setControllerAdvice(new OnnoExceptionHandler()).build();

    @Test
    void exposesFormOnlyValidationAndExplicitHttpReasons() throws Exception {
        JsonNode validation = body("/test/validation", 400);
        assertThat(validation.path("code").asText()).isEqualTo("validation");
        assertThat(validation.path("formErrors").get(0).asText()).isEqualTo("Dates overlap");
        assertThat(body("/test/status", 403).path("detail").asText()).isEqualTo("Publishing is disabled");
    }

    @Test
    void retainsDomainStatusAndDoesNotExposeUnexpectedExceptions() throws Exception {
        assertThat(body("/test/missing", 404).path("code").asText()).isEqualTo("not_found");
        assertThat(body("/test/internal", 500).path("detail").asText())
                .isEqualTo("An unexpected server error occurred");
    }

    private JsonNode body(String path, int expectedStatus) throws Exception {
        var response = mvc.perform(get(path))
                .andExpect(status().is(expectedStatus))
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andReturn().getResponse();
        return new ObjectMapper().readTree(response.getContentAsByteArray());
    }

    @RestController
    static class Endpoints {
        @GetMapping("/test/validation") void validation() { throw new ValidationException("Dates overlap"); }
        @GetMapping("/test/status") void status() {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Publishing is disabled");
        }
        @GetMapping("/test/missing") void missing() { throw new NotFoundException("No such record"); }
        @GetMapping("/test/internal") void internal() { throw new IllegalStateException("private data"); }
    }
}
