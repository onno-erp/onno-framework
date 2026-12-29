package su.onno.auth.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;
import su.onno.agent.spi.AgentFileReader;
import su.onno.agent.spi.AgentWorkspace;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;

/**
 * The agent chat. A Chat Completions-compatible endpoint wins over an OpenAI API key, which wins over
 * each user connecting their own ChatGPT account; with none of them configured there is no chat.
 */
@AutoConfiguration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@Conditional(AgentConfiguration.Configured.class)
@EnableConfigurationProperties(AgentProperties.class)
public class AgentConfiguration {
    private static final String DEFAULT_MODEL = "gpt-6.1-terra";

    @Bean
    @Conditional(SignInConfigured.class)
    OpenAiChatGptOAuth openAiChatGptOAuth(AgentProperties properties) {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(15));
        var decoder = NimbusJwtDecoder.withJwkSetUri(OpenAiChatGptOAuth.ISSUER + "/.well-known/jwks.json").build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(OpenAiChatGptOAuth.ISSUER));
        return new OpenAiChatGptOAuth(properties.openai().hostId(),
                RestClient.builder().requestFactory(factory).build(), decoder);
    }

    @Bean
    @Conditional(SignInConfigured.class)
    AgentConnectionController agentConnectionController(OpenAiChatGptOAuth oauth) {
        return new AgentConnectionController(oauth);
    }

    @Bean
    AgentProvider agentProvider(AgentProperties properties, Environment environment,
                                ObjectProvider<OpenAiChatGptOAuth> oauth) {
        if (properties.enabled() && (StringUtils.hasText(properties.baseUrl()) || !openAiKey(properties, environment).isEmpty())) {
            return serverProvider(properties, environment);
        }
        return new ChatGptPlanProvider(oauth.getObject(), new OpenAiResponses(client()));
    }

    private static RestClient client() {
        // HTTP/1.1: self-hosted gateways often mishandle the upgrade request the JDK client opens with.
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(Duration.ofMinutes(3));
        return RestClient.builder().requestFactory(factory).build();
    }

    static ServerAgentProvider serverProvider(AgentProperties properties, Environment environment) {
        if (StringUtils.hasText(properties.baseUrl())) {
            return new ChatCompletionsProvider(chatCompletionsEndpoint(properties.baseUrl().strip()),
                    required("api-key", properties.apiKey()), required("model", properties.model()), client());
        }
        var key = openAiKey(properties, environment);
        if (key.isEmpty()) {
            throw new IllegalArgumentException("onno.agent.background-enabled requires a server-side provider key");
        }
        var model = firstText(properties.openai().model(), environment.getProperty("OPENAI_MODEL"));
        return new OpenAiApiKeyProvider(key, model.isEmpty() ? DEFAULT_MODEL : model, new OpenAiResponses(client()));
    }

    @Bean
    AgentController agentController(AgentProvider provider, AgentProperties properties,
                                    ObjectProvider<AgentWorkspace> workspace, ObjectProvider<AgentFileReader> fileReader,
                                    ObjectProvider<ObjectMapper> json) {
        return new AgentController(provider,
                new AgentQuota(properties.requestsPerMinute(), properties.requestsPerDay()),
                properties.workspaceAccess() ? workspace.getIfAvailable() : null,
                fileReader.getIfAvailable(() -> (data, maxLength) -> null), properties.permissions().limit(),
                json.getIfAvailable(() -> new ObjectMapper().findAndRegisterModules()));
    }

    private static String openAiKey(AgentProperties properties, Environment environment) {
        return firstText(properties.openai().apiKey(), environment.getProperty("OPENAI_API_KEY"));
    }

    private static String firstText(String preferred, String fallback) {
        return StringUtils.hasText(preferred) ? preferred.strip() : fallback == null ? "" : fallback.strip();
    }

    private static URI chatCompletionsEndpoint(String baseUrl) {
        URI uri;
        try {
            uri = URI.create(baseUrl);
        } catch (IllegalArgumentException e) {
            throw invalidBaseUrl();
        }
        if (uri.getHost() == null || uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                || !("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))) {
            throw invalidBaseUrl();
        }
        return URI.create(baseUrl.replaceFirst("/+$", "") + "/chat/completions");
    }

    private static IllegalArgumentException invalidBaseUrl() {
        return new IllegalArgumentException("onno.agent.base-url must be an absolute HTTP(S) API base URL"
                + " without credentials, a query or a fragment");
    }

    private static String required(String name, String value) {
        if (!StringUtils.hasText(value)) {
            throw new IllegalArgumentException(
                    "onno.agent." + name + " is required when onno.agent.base-url is set");
        }
        return value.strip();
    }

    private static AgentProperties bind(ConditionContext context) {
        return Binder.get(context.getEnvironment()).bindOrCreate("onno.agent", AgentProperties.class);
    }

    static final class SignInConfigured implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return bind(context).openai().hostId() != null;
        }
    }

    static final class Configured implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            var properties = bind(context);
            return properties.openai().hostId() != null || properties.enabled()
                    && (StringUtils.hasText(properties.baseUrl())
                    || !openAiKey(properties, context.getEnvironment()).isEmpty());
        }
    }
}
