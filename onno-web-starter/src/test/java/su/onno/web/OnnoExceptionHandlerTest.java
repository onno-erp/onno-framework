package su.onno.web;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import su.onno.error.*;
import su.onno.ui.ActionRejectedException;
import su.onno.validation.ValidationException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class OnnoExceptionHandlerTest {
    private MockMvc mvc;
    @BeforeEach void setUp() {
        mvc = MockMvcBuilders.standaloneSetup(new Failures())
                .setControllerAdvice(new OnnoExceptionHandler()).build();
    }

    @Test void registersWithoutUiAndWithoutErrorMessageOptIn() {
        new WebApplicationContextRunner().withConfiguration(AutoConfigurations.of(
                        org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration.class,
                        org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration.class,
                        OnnoWebAutoConfiguration.class))
                .withBean(Failures.class, Failures::new)
                .withPropertyValues("server.error.include-message=never", "server.error.include-stacktrace=never")
                .run(context -> {
                    assertThat(context).hasSingleBean(OnnoExceptionHandler.class);
                    MockMvcBuilders.webAppContextSetup(context).build().perform(get("/failure/http"))
                            .andExpect(status().isForbidden())
                            .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                            .andExpect(jsonPath("$.detail").value("UI is in read-only mode"));
                });
    }

    @Test void exposesExpectedMessagesAndValidationDetails() throws Exception {
        mvc.perform(get("/failure/validation"))
                .andExpect(status().isBadRequest()).andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:onno:error:validation"))
                .andExpect(jsonPath("$.title").value("Bad Request"))
                .andExpect(jsonPath("$.status").value(400)).andExpect(jsonPath("$.detail").value("Cannot save"))
                .andExpect(jsonPath("$.instance").value(org.hamcrest.Matchers.startsWith("urn:uuid:")))
                .andExpect(jsonPath("$.fieldErrors.quantity[0]").value("Must be positive"))
                .andExpect(jsonPath("$.formErrors[0]").value("Dates overlap"));
        mvc.perform(get("/failure/http")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("UI is in read-only mode"));
    }

    @Test void mapsDomainCategoriesAndCarriesBalanceData() throws Exception {
        for (var entry : Map.of("missing",404,"denied",403,"conflict",409,"balance",409).entrySet()) {
            mvc.perform(get("/failure/" + entry.getKey())).andExpect(status().is(entry.getValue()));
        }
        mvc.perform(get("/failure/balance")).andExpect(jsonPath("$.code").value("insufficient_balance"))
                .andExpect(jsonPath("$.register").value("Stock"))
                .andExpect(jsonPath("$.dimensions.product").value("P-1"))
                .andExpect(jsonPath("$.resource").value("quantity"))
                .andExpect(jsonPath("$.shortfall").value(3));
    }

    @Test void preservesDomainRejectionsWrappedByRepositoryAdapters() throws Exception {
        mvc.perform(get("/failure/wrappedValidation")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.quantity[0]").value("Must be positive"));
        mvc.perform(get("/failure/wrappedLock")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("optimistic_lock"));
    }

    @Test void retainsActionPresentationInsideTheProblem() throws Exception {
        mvc.perform(get("/failure/action")).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.detail").value("Approval blocked"))
                .andExpect(jsonPath("$.feedback.presentation").value("dialog"))
                .andExpect(jsonPath("$.fieldErrors.reason[0]").value("Explain why"))
                .andExpect(jsonPath("$.formErrors[0]").value("Manager approval required"));
    }

    @Test void hidesUnexpectedDetailsAndNormalizesMvcFailures() throws Exception {
        for (String kind : List.of("internal", "bug", "http500")) {
            mvc.perform(get("/failure/" + kind)).andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.detail").value("An unexpected server error occurred"))
                    .andExpect(jsonPath("$.trace").doesNotExist()).andExpect(jsonPath("$.exception").doesNotExist());
        }
        mvc.perform(get("/uuid/not-a-uuid")).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        mvc.perform(post("/json").contentType(MediaType.APPLICATION_JSON).content("{"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("http_error"));
        mvc.perform(post("/failure/http")).andExpect(status().isMethodNotAllowed())
                .andExpect(header().exists("Allow")).andExpect(jsonPath("$.status").value(405));
    }

    @RestController static class Failures {
        @GetMapping("/failure/{kind}") void fail(@PathVariable String kind) {
            throw switch (kind) {
                case "validation" -> new ValidationException("Cannot save", Map.of("quantity", List.of("Must be positive")), List.of("Dates overlap"));
                case "wrappedValidation" -> new RuntimeException("repository wrapper", new ValidationException("Must be positive", "quantity"));
                case "wrappedLock" -> new RuntimeException("repository wrapper", new org.springframework.dao.OptimisticLockingFailureException("secret SQL"));
                case "missing" -> new NotFoundException("Unknown work item");
                case "denied" -> new AccessDeniedException("Not a candidate");
                case "conflict" -> new DocumentStateException("Already posted");
                case "balance" -> new InsufficientBalanceException("Not enough stock", "Stock", Map.of("product", "P-1"), "quantity", new BigDecimal("3"));
                case "action" -> ActionRejectedException.builder().message("Approval blocked").fieldError("reason", "Explain why").formError("Manager approval required").build();
                case "http" -> new ResponseStatusException(HttpStatus.FORBIDDEN, "UI is in read-only mode");
                case "http500" -> new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "secret SQL");
                case "internal" -> new FrameworkException("secret SQL", new RuntimeException("credentials"));
                default -> new IllegalStateException("secret SQL");
            };
        }
        @GetMapping("/uuid/{id}") void uuid(@PathVariable UUID id) {}
        @PostMapping("/json") void json(@RequestBody Map<String,Object> body) {}
    }
}
