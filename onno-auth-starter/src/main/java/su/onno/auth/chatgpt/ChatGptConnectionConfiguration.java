package su.onno.auth.chatgpt;

import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.UUID;

@AutoConfiguration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@ConditionalOnProperty("onno.auth.chatgpt.host-id")
@EnableConfigurationProperties(ChatGptConnectionConfiguration.Properties.class)
public class ChatGptConnectionConfiguration {

    /** @param hostId Stable UUID for this installation. Unset disables the experimental ChatGPT connection. */
    @ConfigurationProperties("onno.auth.chatgpt")
    record Properties(UUID hostId) {
    }

    @Bean
    ChatGptConnectionController chatGptConnectionController(Properties properties) {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(15));
        var decoder = NimbusJwtDecoder.withJwkSetUri(ChatGptConnectionController.ISSUER + "/.well-known/jwks.json").build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(ChatGptConnectionController.ISSUER));
        return new ChatGptConnectionController(properties.hostId(), RestClient.builder().requestFactory(factory).build(), decoder);
    }
    @Bean
    ChatGptChatController chatGptChatController(ChatGptConnectionController connection) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(Duration.ofMinutes(2));
        return new ChatGptChatController(connection,
                new ChatGptResponses(RestClient.builder().requestFactory(factory).build()));
    }
}
