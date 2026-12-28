package su.onno.error.http;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.example.host.HostController;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import su.onno.command.CommandRejectedException;
import su.onno.error.AccessDeniedException;
import su.onno.error.DocumentStateException;
import su.onno.error.FrameworkException;
import su.onno.error.InsufficientBalanceException;
import su.onno.error.NotFoundException;
import su.onno.error.UnsupportedCapabilityException;
import su.onno.validation.ValidationException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class OnnoExceptionHandlerTest {
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        OnnoExceptionHandler domain = new OnnoExceptionHandler(
                (failure, caller) -> caller != null && caller.getName().equals("stock-reader"));
        mvc = MockMvcBuilders.standaloneSetup(new Failures(), new HostController())
                .setControllerAdvice(domain, new OnnoFrameworkExceptionHandler(domain)).build();
    }

    @Test
    void registersWithoutUiAndWithoutErrorMessageOptIn() {
        new WebApplicationContextRunner().withConfiguration(AutoConfigurations.of(
                        org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration.class,
                        org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration.class,
                        OnnoErrorAutoConfiguration.class))
                .withBean(Failures.class, Failures::new)
                .withPropertyValues("server.error.include-message=never", "server.error.include-stacktrace=never")
                .run(context -> {
                    assertThat(context).hasSingleBean(OnnoExceptionHandler.class);
                    assertThat(context).hasSingleBean(OnnoFrameworkExceptionHandler.class);
                    MockMvcBuilders.webAppContextSetup(context).build().perform(get("/failure/http"))
                            .andExpect(status().isForbidden())
                            .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                            .andExpect(jsonPath("$.detail").value("UI is in read-only mode"));
                });
    }

    @Test
    void asksTheApplicationsBalanceDisclosureBean() {
        new WebApplicationContextRunner().withConfiguration(AutoConfigurations.of(
                        org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration.class,
                        org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration.class,
                        OnnoErrorAutoConfiguration.class))
                .withBean(Failures.class, Failures::new)
                .withBean(BalanceDisclosure.class, () -> (failure, caller) -> caller != null)
                .run(context -> {
                    MockMvc boot = MockMvcBuilders.webAppContextSetup(context).build();
                    boot.perform(get("/failure/balance").principal(() -> "keeper"))
                            .andExpect(jsonPath("$.shortfall").value(3));
                    boot.perform(get("/failure/balance"))
                            .andExpect(jsonPath("$.shortfall").doesNotExist());
                });
    }

    @Test
    void keepsBootProblemDetailsForApplicationControllersOnlyWhenEnabled() {
        new WebApplicationContextRunner().withConfiguration(AutoConfigurations.of(
                        org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration.class,
                        org.springframework.boot.autoconfigure.http.HttpMessageConvertersAutoConfiguration.class,
                        org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration.class,
                        OnnoErrorAutoConfiguration.class))
                .withBean(Failures.class, Failures::new)
                .withBean(HostController.class, HostController::new)
                .withPropertyValues("spring.mvc.problemdetails.enabled=true")
                .run(context -> {
                    assertThat(context.getBeansOfType(
                            org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler.class))
                            .hasSize(2);
                    MockMvc boot = MockMvcBuilders.webAppContextSetup(context).build();
                    // Framework controllers keep the onno problem although Boot's handler goes first.
                    boot.perform(get("/failure/http")).andExpect(status().isForbidden())
                            .andExpect(jsonPath("$.code").value("http_error"))
                            .andExpect(jsonPath("$.detail").value("UI is in read-only mode"))
                            .andExpect(jsonPath("$.instance").value(org.hamcrest.Matchers.startsWith("urn:uuid:")));
                    boot.perform(get("/uuid/not-a-uuid")).andExpect(status().isBadRequest())
                            .andExpect(jsonPath("$.code").value("http_error"))
                            .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.not(
                                    org.hamcrest.Matchers.containsString("not-a-uuid"))));
                    boot.perform(get("/failure/missing")).andExpect(status().isNotFound())
                            .andExpect(jsonPath("$.code").value("not_found"));
                    // An application controller keeps Boot's problem for its MVC errors.
                    boot.perform(get("/host/uuid/not-a-uuid")).andExpect(status().isBadRequest())
                            .andExpect(jsonPath("$.type").value("about:blank"))
                            .andExpect(jsonPath("$.code").doesNotExist());
                    boot.perform(get("/host/typed")).andExpect(status().isNotFound())
                            .andExpect(jsonPath("$.code").value("not_found"));
                });
    }

    @Test
    void exposesExpectedMessagesAndValidationDetails() throws Exception {
        mvc.perform(get("/failure/validation"))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:onno:error:validation"))
                .andExpect(jsonPath("$.title").value("Bad Request"))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.detail").value("Cannot save"))
                .andExpect(jsonPath("$.instance").value(org.hamcrest.Matchers.startsWith("urn:uuid:")))
                .andExpect(jsonPath("$.fieldErrors.quantity[0]").value("Must be positive"))
                .andExpect(jsonPath("$.formErrors[0]").value("Dates overlap"));
        mvc.perform(get("/failure/http")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("UI is in read-only mode"));
    }

    @Test
    void mapsDomainCategoriesAndCarriesBalanceData() throws Exception {
        for (var entry : Map.of("missing", 404, "denied", 403, "conflict", 409, "balance", 409).entrySet()) {
            mvc.perform(get("/failure/" + entry.getKey())).andExpect(status().is(entry.getValue()));
        }
        mvc.perform(get("/failure/balance").principal(() -> "stock-reader"))
                .andExpect(jsonPath("$.code").value("insufficient_balance"))
                .andExpect(jsonPath("$.register").value("Stock"))
                .andExpect(jsonPath("$.dimensions.product").value("P-1"))
                .andExpect(jsonPath("$.resource").value("quantity"))
                .andExpect(jsonPath("$.shortfall").value(3));
    }

    @Test
    void keepsTheBalanceOfARegisterFromACallerTheDisclosureDoesNotAdmit() throws Exception {
        // A poster who may not read the register learns that and where it fell short, not by how much.
        mvc.perform(get("/failure/balance").principal(() -> "poster"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.register").value("Stock"))
                .andExpect(jsonPath("$.resource").value("quantity"))
                .andExpect(jsonPath("$.detail").value("Not enough stock"))
                .andExpect(jsonPath("$.dimensions").doesNotExist())
                .andExpect(jsonPath("$.shortfall").doesNotExist());
        // Without a BalanceDisclosure bean nobody is admitted.
        OnnoExceptionHandler bare = new OnnoExceptionHandler();
        MockMvcBuilders.standaloneSetup(new Failures()).setControllerAdvice(bare).build()
                .perform(get("/failure/balance").principal(() -> "stock-reader"))
                .andExpect(jsonPath("$.register").value("Stock"))
                .andExpect(jsonPath("$.shortfall").doesNotExist());
    }

    @Test
    void preservesDomainRejectionsWrappedByRepositoryAdapters() throws Exception {
        mvc.perform(get("/failure/wrappedValidation")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.quantity[0]").value("Must be positive"));
        mvc.perform(get("/failure/wrappedLock")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("optimistic_lock"));
    }

    @Test
    void retainsCommandPresentationInsideTheProblem() throws Exception {
        mvc.perform(get("/failure/command")).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.detail").value("Approval blocked"))
                .andExpect(jsonPath("$.feedback.message").value("Approval blocked"))
                .andExpect(jsonPath("$.fieldErrors.reason[0]").value("Explain why"))
                .andExpect(jsonPath("$.formErrors[0]").value("Manager approval required"));
    }

    @Test
    void hidesInternalDetailsButKeepsDeliberateServerErrorReasons() throws Exception {
        for (String kind : List.of("internal", "bug", "http500")) {
            mvc.perform(get("/failure/" + kind)).andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.detail").value(OnnoProblems.UNEXPECTED))
                    .andExpect(jsonPath("$.trace").doesNotExist())
                    .andExpect(jsonPath("$.exception").doesNotExist());
        }
        mvc.perform(get("/failure/upstream")).andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.detail").value("Gmail did not answer; try again"));
        mvc.perform(get("/failure/unsupported")).andExpect(status().isNotImplemented())
                .andExpect(jsonPath("$.code").value("unsupported_capability"))
                .andExpect(jsonPath("$.detail").value("This provider cannot do that"));
    }

    @Test
    void normalizesMvcFailures() throws Exception {
        mvc.perform(get("/uuid/not-a-uuid")).andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        mvc.perform(post("/json").contentType(MediaType.APPLICATION_JSON).content("{"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("http_error"));
        // No controller is chosen for a method mismatch, so no controller-scoped advice applies:
        // Spring answers it itself, with the Allow header.
        mvc.perform(post("/failure/http")).andExpect(status().isMethodNotAllowed())
                .andExpect(header().exists("Allow"));
    }

    @Test
    void leavesApplicationControllersToSpringExceptForTypedFailures() throws Exception {
        // A typed framework failure reads the same wherever it is thrown.
        mvc.perform(get("/host/typed")).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("not_found"));
        // Anything else from an application controller is not rewritten: a Spring Security denial
        // must still reach Spring Security, and an IllegalArgumentException is not a 400.
        assertThatThrownBy(() -> mvc.perform(get("/host/security")))
                .hasRootCauseInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        assertThatThrownBy(() -> mvc.perform(get("/host/illegal")))
                .hasRootCauseInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void staysQuietWhenTheClientIsGoneOrTheAnswerIsAlreadyStreaming() throws Exception {
        // A disconnected client is not a server failure and gets no body.
        mvc.perform(get("/stream/disconnected")).andExpect(status().isOk())
                .andExpect(content().string(""));
        // A failure after the first bytes cannot change the status or append a problem.
        mvc.perform(get("/stream/partial")).andExpect(status().isOk())
                .andExpect(content().string("name;total"));
    }

    @RestController
    static class Failures {
        @GetMapping("/stream/disconnected")
        void disconnected() {
            throw new java.io.UncheckedIOException(new ClientAbortException());
        }

        @GetMapping("/stream/partial")
        void partial(jakarta.servlet.http.HttpServletResponse response) throws java.io.IOException {
            response.getWriter().write("name;total");
            response.flushBuffer();
            throw new IllegalStateException("secret SQL");
        }

        @GetMapping("/failure/{kind}")
        void fail(@PathVariable String kind) {
            throw switch (kind) {
                case "validation" -> new ValidationException("Cannot save",
                        Map.of("quantity", List.of("Must be positive")), List.of("Dates overlap"));
                case "wrappedValidation" -> new RuntimeException("repository wrapper",
                        new ValidationException("Must be positive", "quantity"));
                case "wrappedLock" -> new RuntimeException("repository wrapper",
                        new org.springframework.dao.OptimisticLockingFailureException("secret SQL"));
                case "missing" -> new NotFoundException("Unknown work item");
                case "denied" -> new AccessDeniedException("Not a candidate");
                case "conflict" -> new DocumentStateException("Already posted");
                case "balance" -> new InsufficientBalanceException("Not enough stock", "Stock",
                        Map.of("product", "P-1"), "quantity", new BigDecimal("3"));
                case "command" -> CommandRejectedException.builder().message("Approval blocked")
                        .fieldError("reason", "Explain why").formError("Manager approval required").build();
                case "http" -> new ResponseStatusException(HttpStatus.FORBIDDEN, "UI is in read-only mode");
                case "http500" -> new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "secret SQL");
                case "upstream" -> new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Gmail did not answer; try again");
                case "unsupported" -> new UnsupportedCapabilityException("This provider cannot do that");
                case "internal" -> new FrameworkException("secret SQL", new RuntimeException("credentials"));
                default -> new IllegalStateException("secret SQL");
            };
        }

        @GetMapping("/uuid/{id}")
        void uuid(@PathVariable UUID id) {
        }

        @PostMapping("/json")
        void json(@RequestBody Map<String, Object> body) {
        }
    }

    /** Named like Tomcat's, which is how Spring recognizes a client that went away. */
    static class ClientAbortException extends java.io.IOException {
        ClientAbortException() {
            super("Connection reset");
        }
    }
}
