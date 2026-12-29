package su.onno.auth.agent;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;
import su.onno.agent.spi.AgentRuntime;
import su.onno.agent.spi.AgentToolContributor;
import su.onno.agent.spi.AgentWorkspace;

/** Also applies to workers with no servlet application or interactive chat. */
@AutoConfiguration(after = AgentConfiguration.class)
@ConditionalOnProperty(prefix = "onno.agent", name = "background-enabled", havingValue = "true")
@EnableConfigurationProperties(AgentProperties.class)
public class BackgroundAgentConfiguration {
    @Bean
    @ConditionalOnMissingBean(AgentRuntime.class)
    AgentRuntime agentRuntime(AgentProperties properties, Environment environment,
                              ObjectProvider<AgentProvider> chat, ObjectProvider<AgentWorkspace> workspace,
                              ObjectProvider<AgentToolContributor> contributors) {
        var provider = chat.getIfAvailable() instanceof ServerAgentProvider shared ? shared
                : AgentConfiguration.serverProvider(properties, environment);
        return new BackgroundAgentRuntime(provider, new AgentQuota(properties.requestsPerMinute(), properties.requestsPerDay()),
                properties.workspaceAccess(), workspace::getIfAvailable, () -> contributors.orderedStream().toList());
    }
}
