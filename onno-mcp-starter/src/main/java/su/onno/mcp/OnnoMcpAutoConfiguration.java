package su.onno.mcp;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import su.onno.metadata.MetadataRegistry;
import su.onno.process.ProcessDefinitions;
import su.onno.service.CatalogCommandService;
import su.onno.service.CatalogQueryService;
import su.onno.service.DocumentCommandService;
import su.onno.service.DocumentQueryService;
import su.onno.service.RegisterQueryService;
import su.onno.service.AccessService;
import su.onno.service.WebProperties;
import su.onno.service.OnnoServicesAutoConfiguration;

import io.modelcontextprotocol.json.McpJsonMapper;
import io.modelcontextprotocol.json.jackson2.JacksonMcpJsonMapper;
import io.modelcontextprotocol.server.McpServer;
import io.modelcontextprotocol.server.McpServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.server.McpSyncServer;
import io.modelcontextprotocol.server.transport.HttpServletStreamableServerTransportProvider;
import io.modelcontextprotocol.spec.McpSchema.ServerCapabilities;

import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.servlet.ServletRegistrationBean;
import org.springframework.beans.factory.config.ConfigurableListableBeanFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Auto-configuration for the onno MCP server.
 *
 * <p>Mounts a Model Context Protocol streamable-HTTP endpoint that exposes the
 * application's metadata-driven business model as tools. Tools are generated generically
 * from the {@link MetadataRegistry} (plus one tool per entity command, see
 * {@link CommandToolProvider}) and every call is enforced through the same
 * {@link AccessService} role model as the web UI, running as the authenticated user
 * captured by {@link McpPrincipalContext}.
 *
 * <p>Requires Spring Security on the classpath (the identity bridge has no meaning
 * without it); the {@code /mcp} HTTP Basic filter chain is contributed by
 * {@link McpSecurityConfiguration}.
 */
@AutoConfiguration(after = OnnoServicesAutoConfiguration.class,
        afterName = "su.onno.auth.OnnoAuthAutoConfiguration")
@ConditionalOnClass({McpServer.class, HttpServletStreamableServerTransportProvider.class,
        SecurityContextHolder.class})
@ConditionalOnBean(MetadataRegistry.class)
@EnableConfigurationProperties(OnnoMcpProperties.class)
@ConditionalOnProperty(prefix = "onno.mcp", name = "enabled", havingValue = "true", matchIfMissing = true)
public class OnnoMcpAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean
    public McpJsonMapper onnoMcpJsonMapper() {
        ObjectMapper mapper = new ObjectMapper()
                .findAndRegisterModules()
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
        return new JacksonMcpJsonMapper(mapper);
    }

    @Bean
    @ConditionalOnMissingBean
    public MetadataToolFactory metadataToolFactory(
                                                   MetadataRegistry registry,
                                                   ProcessDefinitions processDefinitions,
                                                   AccessService access,
                                                   CatalogQueryService catalogQuery,
                                                   DocumentQueryService documentQuery,
                                                   RegisterQueryService registerQuery,
                                                   CatalogCommandService catalogCommands,
                                                   DocumentCommandService documentCommands,
                                                   OnnoMcpProperties properties, WebProperties webProperties,
                                                   McpJsonMapper json) {
        return new MetadataToolFactory(registry, processDefinitions, access,
                catalogQuery, documentQuery, registerQuery,
                catalogCommands, documentCommands, properties, webProperties, json);
    }

    /** Every static entity command as a tool, run through the shared {@code CommandService}. */
    @Bean
    @ConditionalOnBean(su.onno.service.CommandService.class)
    public CommandToolProvider commandToolProvider(MetadataRegistry registry,
                                                   su.onno.service.CommandService commandService,
                                                   OnnoMcpProperties properties, McpJsonMapper json) {
        return new CommandToolProvider(registry, commandService, properties, json);
    }

    /** Read-only {@code period_close_status} tool, when period close is enabled. */
    @Bean
    @ConditionalOnBean(su.onno.period.PeriodCloseService.class)
    @ConditionalOnMissingBean
    public PeriodCloseMcpTools periodCloseMcpTools(su.onno.period.PeriodCloseService periods) {
        return new PeriodCloseMcpTools(periods);
    }

    @Bean
    public McpToolProvider annotatedMcpToolProvider(ConfigurableListableBeanFactory beanFactory,
                                                   OnnoMcpProperties properties, WebProperties webProperties,
                                                   McpJsonMapper json,
                                                   org.springframework.beans.factory.ObjectProvider<su.onno.access.RoleGrants> grants) {
        return new AnnotatedMcpToolProvider(beanFactory, properties, webProperties, json,
                grants.getIfAvailable(su.onno.access.RoleGrants::open));
    }

    @Bean
    @ConditionalOnMissingBean
    public HttpServletStreamableServerTransportProvider onnoMcpTransportProvider(
            McpJsonMapper json, OnnoMcpProperties properties,
            org.springframework.beans.factory.ObjectProvider<su.onno.service.AccessSubjectResolver> subjects) {
        return HttpServletStreamableServerTransportProvider.builder()
                .jsonMapper(json)
                .mcpEndpoint(properties.getEndpoint())
                .contextExtractor(new McpPrincipalContext(subjects.getIfAvailable()))
                .build();
    }

    @Bean
    public ServletRegistrationBean<HttpServletStreamableServerTransportProvider> onnoMcpServletRegistration(
            HttpServletStreamableServerTransportProvider provider, OnnoMcpProperties properties) {
        ServletRegistrationBean<HttpServletStreamableServerTransportProvider> registration =
                new ServletRegistrationBean<>(provider, properties.getEndpoint());
        registration.setName("onnoMcpServlet");
        registration.setAsyncSupported(true);
        registration.setLoadOnStartup(1);
        return registration;
    }

    @Bean
    @ConditionalOnMissingBean
    public McpSyncServer onnoMcpServer(HttpServletStreamableServerTransportProvider provider,
                                       List<McpToolProvider> toolProviders, WebProperties webProperties,
                                       OnnoMcpProperties properties) {
        String instructions = properties.getInstructions() == null || properties.getInstructions().isBlank()
                ? "Tools to read and edit this onno business application (catalogs, documents, registers). "
                + "Call describe_metadata first to learn entity and field names. All access is enforced by "
                + "the connecting user's roles."
                : properties.getInstructions();

        List<SyncToolSpecification> tools = mergeTools(toolProviders, webProperties.isReadOnly());

        return McpServer.sync(provider)
                .serverInfo(properties.getServerName(), properties.getServerVersion())
                .capabilities(ServerCapabilities.builder().tools(true).build())
                .instructions(instructions)
                .tools(tools)
                .build();
    }

    static List<SyncToolSpecification> mergeTools(List<McpToolProvider> providers, boolean readOnly) {
        Map<String, SyncToolSpecification> tools = new LinkedHashMap<>();
        for (McpToolProvider provider : providers) {
            for (var tool : provider.tools()) {
                // SDK providers bypass the annotated and generated tool factories.
                var hints = tool.tool().annotations();
                if (readOnly && (hints == null || !Boolean.TRUE.equals(hints.readOnlyHint()))) {
                    continue;
                }
                String name = tool.tool().name();
                if (tools.putIfAbsent(name, tool) != null) {
                    throw new IllegalStateException("Duplicate MCP tool name: " + name);
                }
            }
        }
        return List.copyOf(tools.values());
    }
}
