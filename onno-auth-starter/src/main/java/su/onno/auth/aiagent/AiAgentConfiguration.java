package su.onno.auth.aiagent;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;

import java.net.URI;
import java.time.Duration;

@AutoConfiguration(after = ChatGptConnectionConfiguration.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@Conditional(AiAgentConfiguration.Configured.class)
public class AiAgentConfiguration {
    private static final String COMPATIBLE_BASE_URL = "ONNO_AGENT_BASE_URL";
    private static final String DEFAULT_MODEL = "gpt-6.1-terra";

    @Bean
    AiAgentProvider aiAgentProvider(Environment environment, ObjectProvider<OpenAiChatGptOAuth> oauth) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(Duration.ofMinutes(2));
        var client = RestClient.builder().requestFactory(factory).build();
        boolean enabled = serverKeysEnabled(environment);
        var baseUrl = enabled ? environment.getProperty(COMPATIBLE_BASE_URL, "").strip() : "";
        if (!baseUrl.isEmpty()) {
            var endpoint = chatCompletionsEndpoint(baseUrl);
            return new ChatCompletionsProvider(endpoint, required(environment, "ONNO_AGENT_API_KEY"),
                    required(environment, "ONNO_AGENT_MODEL"), client);
        }
        var responses = new OpenAiResponses(client);
        var key = enabled ? environment.getProperty("OPENAI_API_KEY", "").strip() : "";
        if (!key.isEmpty()) {
            var model = environment.getProperty("OPENAI_MODEL", "").strip();
            return new OpenAiApiKeyProvider(key, model.isEmpty() ? DEFAULT_MODEL : model, responses);
        }
        return new ChatGptPlanProvider(oauth.getObject(), responses);
    }

    @Bean
    AiAgentController aiAgentController(AiAgentProvider provider, Environment environment) {
        return new AiAgentController(provider, new AiAgentQuota(
                environment.getProperty("ONNO_AGENT_REQUESTS_PER_MINUTE", Integer.class, 0),
                environment.getProperty("ONNO_AGENT_REQUESTS_PER_DAY", Integer.class, 0)));
    }

    private static boolean serverKeysEnabled(Environment environment) {
        return environment.getProperty("ONNO_AGENT_ENABLED", Boolean.class, false);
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
        return new IllegalArgumentException(COMPATIBLE_BASE_URL + " must be an absolute HTTP(S) API base URL"
                + " without credentials, a query or a fragment");
    }

    private static String required(Environment environment, String name) {
        var value = environment.getProperty(name, "").strip();
        if (value.isEmpty()) {
            throw new IllegalArgumentException(name + " is required when " + COMPATIBLE_BASE_URL + " is set");
        }
        return value;
    }

    static final class Configured implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            var environment = context.getEnvironment();
            return ChatGptConnectionConfiguration.configured(environment)
                    || serverKeysEnabled(environment) && (StringUtils.hasText(environment.getProperty(COMPATIBLE_BASE_URL))
                    || StringUtils.hasText(environment.getProperty("OPENAI_API_KEY")));
        }
    }
}
