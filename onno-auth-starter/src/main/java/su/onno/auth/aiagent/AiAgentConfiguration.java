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

import java.time.Duration;

@AutoConfiguration(after = ChatGptConnectionConfiguration.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@Conditional(AiAgentConfiguration.Configured.class)
public class AiAgentConfiguration {
    private static final String DEFAULT_MODEL = "gpt-6.1-terra";

    @Bean
    AiAgentProvider aiAgentProvider(Environment environment, ObjectProvider<OpenAiChatGptOAuth> oauth) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(Duration.ofMinutes(2));
        var responses = new OpenAiResponses(RestClient.builder().requestFactory(factory).build());
        var key = environment.getProperty("OPENAI_API_KEY", "").strip();
        if (!key.isEmpty()) {
            var model = environment.getProperty("OPENAI_MODEL", "").strip();
            return new OpenAiApiKeyProvider(key, model.isEmpty() ? DEFAULT_MODEL : model, responses);
        }
        return new ChatGptPlanProvider(oauth.getObject(), responses);
    }

    @Bean
    AiAgentController aiAgentController(AiAgentProvider provider) {
        return new AiAgentController(provider);
    }

    static final class Configured implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            var environment = context.getEnvironment();
            return StringUtils.hasText(environment.getProperty("OPENAI_API_KEY"))
                    || ChatGptConnectionConfiguration.configured(environment);
        }
    }
}
