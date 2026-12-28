package su.onno.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.modelcontextprotocol.common.McpTransportContext;
import io.modelcontextprotocol.json.McpJsonMapper;
import io.modelcontextprotocol.json.jackson2.JacksonMcpJsonMapper;
import io.modelcontextprotocol.server.McpServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.server.McpSyncServerExchange;
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import org.junit.jupiter.api.Test;
import org.springframework.context.support.GenericApplicationContext;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import su.onno.service.ServiceException;
import su.onno.service.WebProperties;

import java.security.Principal;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AnnotatedMcpToolProviderTest {

    private final McpJsonMapper json =
            new JacksonMcpJsonMapper(new ObjectMapper().findAndRegisterModules());

    @Test
    void discoversSchemaAndInvokesTypedBeanMethodAsCaller() {
        OnnoMcpProperties properties = new OnnoMcpProperties();
        try (GenericApplicationContext context = contextWith(SampleTools.class)) {
            SyncToolSpecification tool = new AnnotatedMcpToolProvider(
                    context.getBeanFactory(), properties, json).tools().getFirst();

            assertThat(tool.tool().name()).isEqualTo("shipping_quote");
            assertThat(tool.tool().title()).isEqualTo("Quote shipping");
            assertThat(tool.tool().annotations().readOnlyHint()).isFalse();
            assertThat(tool.tool().inputSchema().required()).containsExactly("packages");
            assertThat(tool.tool().inputSchema().properties().get("speed"))
                    .asString().contains("STANDARD", "EXPRESS");

            CallToolResult result = tool.callHandler().apply(exchange("maria", "OPS"),
                    new CallToolRequest("shipping_quote",
                            Map.of("packages", 3, "speed", "EXPRESS")));

            assertThat(result.isError()).isNotEqualTo(Boolean.TRUE);
            assertThat(result.content().toString()).contains("maria", "EXPRESS", "3");
        }
    }

    enum TestRole implements su.onno.access.RoleKey { OPS, SALES }

    enum OtherRole implements su.onno.access.RoleKey { SALES }

    @Test
    void toolRolesMustBeDeclaredRoles() {
        try (GenericApplicationContext context = contextWith(SampleTools.class)) {
            var properties = new OnnoMcpProperties();
            properties.setWritesEnabled(true);
            var declared = su.onno.access.RoleGrants.of(TestRole.class);
            assertThat(new AnnotatedMcpToolProvider(context.getBeanFactory(), properties,
                    new su.onno.service.WebProperties(), json, declared).tools()).hasSize(1);

            var missing = su.onno.access.RoleGrants.of(OtherRole.class);
            assertThatThrownBy(() -> new AnnotatedMcpToolProvider(context.getBeanFactory(), properties,
                    new su.onno.service.WebProperties(), json, missing).tools())
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("[OPS]")
                    .hasMessageContaining("@McpTool shipping_quote");
        }
    }

    @Test
    void deniesAnonymousAndWrongRole() {
        try (GenericApplicationContext context = contextWith(SampleTools.class)) {
            SyncToolSpecification tool = new AnnotatedMcpToolProvider(
                    context.getBeanFactory(), new OnnoMcpProperties(), json).tools().getFirst();

            CallToolResult anonymous = tool.callHandler().apply(null,
                    new CallToolRequest("shipping_quote", Map.of("packages", 1)));
            CallToolResult wrongRole = tool.callHandler().apply(exchange("maria", "SALES"),
                    new CallToolRequest("shipping_quote", Map.of("packages", 1)));

            assertThat(anonymous.isError()).isTrue();
            assertThat(anonymous.content().toString()).contains("Authentication required");
            assertThat(wrongRole.isError()).isTrue();
            assertThat(wrongRole.content().toString()).contains("Access denied");
        }
    }

    @Test
    void hidesTheMessageOfAnInternalServiceExceptionButNotOfARefusal() {
        try (GenericApplicationContext context = contextWith(FailingTools.class)) {
            SyncToolSpecification tool = new AnnotatedMcpToolProvider(
                    context.getBeanFactory(), new OnnoMcpProperties(), json).tools().getFirst();

            CallToolResult internal = tool.callHandler().apply(exchange("maria", "OPS"),
                    new CallToolRequest("track_shipment", Map.of("internal", true)));
            CallToolResult refused = tool.callHandler().apply(exchange("maria", "OPS"),
                    new CallToolRequest("track_shipment", Map.of("internal", false)));

            assertThat(internal.isError()).isTrue();
            assertThat(internal.content().toString())
                    .contains("An unexpected server error occurred").doesNotContain("jdbc:");
            assertThat(refused.isError()).isTrue();
            assertThat(refused.content().toString()).contains("No such shipment");
        }
    }

    @Test
    void globalWriteGateOmitsNonReadOnlyAnnotatedTools() {
        OnnoMcpProperties properties = new OnnoMcpProperties();
        properties.setWritesEnabled(false);
        try (GenericApplicationContext context = contextWith(SampleTools.class)) {
            assertThat(new AnnotatedMcpToolProvider(
                    context.getBeanFactory(), properties, json).tools()).isEmpty();
        }
    }

    @Test
    void uiReadOnlyGateOmitsNonReadOnlyAnnotatedTools() {
        WebProperties ui = new WebProperties();
        ui.setReadOnly(true);
        try (GenericApplicationContext context = contextWith(SampleTools.class)) {
            assertThat(new AnnotatedMcpToolProvider(
                    context.getBeanFactory(), new OnnoMcpProperties(), ui, json).tools()).isEmpty();
        }
    }

    @Test
    void readOnlyServerOnlyRegistersExplicitlyReadOnlySdkTools() {
        var query = sdkTool("query", true);
        var write = sdkTool("write", false);
        var unknown = sdkTool("unknown", null);
        McpToolProvider provider = () -> List.of(query, write, unknown);
        assertThat(OnnoMcpAutoConfiguration.mergeTools(List.of(provider), true)).containsExactly(query);
        assertThat(OnnoMcpAutoConfiguration.mergeTools(List.of(provider), false))
                .containsExactly(query, write, unknown);
    }

    private SyncToolSpecification sdkTool(String name, Boolean readOnly) {
        var spec = mock(SyncToolSpecification.class);
        var tool = mock(io.modelcontextprotocol.spec.McpSchema.Tool.class);
        when(spec.tool()).thenReturn(tool);
        when(tool.name()).thenReturn(name);
        if (readOnly != null) {
            when(tool.annotations()).thenReturn(new io.modelcontextprotocol.spec.McpSchema.ToolAnnotations(
                    name, readOnly, false, false, false, false));
        }
        return spec;
    }

    @Test
    void mergeRejectsDuplicateToolNamesAcrossProviders() {
        SyncToolSpecification duplicate;
        try (GenericApplicationContext context = contextWith(SampleTools.class)) {
            duplicate = new AnnotatedMcpToolProvider(
                    context.getBeanFactory(), new OnnoMcpProperties(), json).tools().getFirst();
        }
        McpToolProvider first = () -> List.of(duplicate);
        McpToolProvider second = () -> List.of(duplicate);

        assertThatThrownBy(() -> OnnoMcpAutoConfiguration.mergeTools(List.of(first, second), false))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("Duplicate MCP tool name: shipping_quote");
    }

    private static GenericApplicationContext contextWith(Class<?> beanType) {
        GenericApplicationContext context = new GenericApplicationContext();
        context.registerBean(beanType);
        context.refresh();
        return context;
    }

    private static McpSyncServerExchange exchange(String username, String role) {
        var authentication = UsernamePasswordAuthenticationToken.authenticated(
                username, "n/a", List.of(new SimpleGrantedAuthority("ROLE_" + role)));
        McpTransportContext transport = McpTransportContext.create(
                Map.of(McpPrincipalContext.PRINCIPAL_KEY, authentication));
        McpSyncServerExchange exchange = mock(McpSyncServerExchange.class);
        when(exchange.transportContext()).thenReturn(transport);
        return exchange;
    }

    enum Speed {
        STANDARD, EXPRESS
    }

    static class FailingTools {

        @McpTool(name = "track_shipment", description = "Tracks a shipment", roles = "OPS")
        public String track(@McpToolParam(description = "Fail internally") boolean internal) {
            throw internal
                    ? new ServiceException(ServiceException.Status.INTERNAL_SERVER_ERROR,
                            "jdbc:postgresql://db.internal/shipments refused the connection")
                    : new ServiceException(ServiceException.Status.NOT_FOUND, "No such shipment");
        }
    }

    static class SampleTools {

        @McpTool(name = "shipping_quote", title = "Quote shipping",
                description = "Quotes a shipment", roles = "OPS",
                readOnly = false, idempotent = true)
        public Map<String, Object> quote(
                @McpToolParam(description = "Number of packages") int packages,
                @McpToolParam(required = false) Optional<Speed> speed,
                Principal principal) {
            return Map.of(
                    "packages", packages,
                    "speed", speed.orElse(Speed.STANDARD).name(),
                    "requestedBy", principal.getName());
        }
    }
}
