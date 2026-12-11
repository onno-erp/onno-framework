package su.onno.auth.agent;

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

/** The experimental agent chat, answered by OpenAI when {@code onno.agent.openai.host-id} is set. */
@AutoConfiguration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@ConditionalOnProperty("onno.agent.openai.host-id")
@EnableConfigurationProperties(AgentConfiguration.OpenAiProperties.class)
public class AgentConfiguration {

    /** @param hostId Stable UUID for this installation. Unset disables the experimental agent chat. */
    @ConfigurationProperties("onno.agent.openai")
    record OpenAiProperties(UUID hostId) {
    }

    @Bean
    AgentProvider openAiAgentProvider(OpenAiProperties properties) {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        var authFactory = new JdkClientHttpRequestFactory(client);
        authFactory.setReadTimeout(Duration.ofSeconds(15));
        var apiFactory = new SimpleClientHttpRequestFactory();
        apiFactory.setConnectTimeout(Duration.ofSeconds(5));
        apiFactory.setReadTimeout(Duration.ofMinutes(2));
        var decoder = NimbusJwtDecoder.withJwkSetUri(OpenAiAgentProvider.ISSUER + "/.well-known/jwks.json").build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(OpenAiAgentProvider.ISSUER));
        return new OpenAiAgentProvider(properties.hostId(),
                RestClient.builder().requestFactory(authFactory).build(),
                RestClient.builder().requestFactory(apiFactory).build(), decoder);
    }

    @Bean
    AgentConnectionController agentConnectionController(AgentProvider provider) {
        return new AgentConnectionController(provider);
    }

    @Bean
    AgentChatController agentChatController(AgentConnectionController connection, AgentProvider provider) {
        return new AgentChatController(connection, provider);
    }
}
