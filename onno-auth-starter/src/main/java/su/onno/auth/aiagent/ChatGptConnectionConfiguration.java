package su.onno.auth.aiagent;

import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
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

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.UUID;

@AutoConfiguration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@Conditional(ChatGptConnectionConfiguration.Configured.class)
@EnableConfigurationProperties(ChatGptConnectionConfiguration.Properties.class)
public class ChatGptConnectionConfiguration {

    /** @param hostId Stable UUID for this installation. Unset disables the experimental ChatGPT connection. */
    @ConfigurationProperties("onno.auth.chatgpt")
    record Properties(UUID hostId) {
    }

    @Bean
    OpenAiChatGptOAuth openAiChatGptOAuth(Properties properties) {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(15));
        var decoder = NimbusJwtDecoder.withJwkSetUri(OpenAiChatGptOAuth.ISSUER + "/.well-known/jwks.json").build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(OpenAiChatGptOAuth.ISSUER));
        return new OpenAiChatGptOAuth(properties.hostId(),
                RestClient.builder().requestFactory(factory).build(), decoder);
    }

    @Bean
    ChatGptConnectionController chatGptConnectionController(OpenAiChatGptOAuth oauth) {
        return new ChatGptConnectionController(oauth);
    }

    static boolean configured(Environment environment) {
        return StringUtils.hasText(environment.getProperty("onno.auth.chatgpt.host-id"));
    }

    static final class Configured implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return configured(context.getEnvironment());
        }
    }
}
