package su.onno.auth.agent;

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
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;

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
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(Duration.ofMinutes(2));
        var client = RestClient.builder().requestFactory(factory).build();
        if (properties.enabled() && StringUtils.hasText(properties.baseUrl())) {
            return new ChatCompletionsProvider(chatCompletionsEndpoint(properties.baseUrl().strip()),
                    required("api-key", properties.apiKey()), required("model", properties.model()), client);
        }
        var responses = new OpenAiResponses(client);
        var key = openAiKey(properties, environment);
        if (properties.enabled() && !key.isEmpty()) {
            var model = firstText(properties.openai().model(), environment.getProperty("OPENAI_MODEL"));
            return new OpenAiApiKeyProvider(key, model.isEmpty() ? DEFAULT_MODEL : model, responses);
        }
        return new ChatGptPlanProvider(oauth.getObject(), responses);
    }

    @Bean
    AgentController agentController(AgentProvider provider, AgentProperties properties) {
        return new AgentController(provider,
                new AgentQuota(properties.requestsPerMinute(), properties.requestsPerDay()));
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
