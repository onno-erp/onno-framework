package su.onno.auth.agent;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;

import su.onno.agent.spi.AgentPermissions;
import su.onno.agent.spi.AgentPermissions.Level;

import static org.assertj.core.api.Assertions.assertThat;

class AgentConfigurationTest {
    private static final String CHATGPT_HOST = "onno.agent.openai.host-id=40a2e8e4-8e7c-49cc-ae8d-a3ad04e6aa56";

    private final WebApplicationContextRunner runner = new WebApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(AgentConfiguration.class));

    @Test
    void serverCredentialsAloneDoNotEnableChat() {
        runner.withPropertyValues("OPENAI_API_KEY=test-key", "onno.agent.base-url=https://example.invalid",
                "onno.agent.openai.host-id=").run(context -> assertThat(context).doesNotHaveBean(AgentController.class));
        runner.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=test-key").run(context ->
                assertThat(context.getBean(AgentProvider.class)).isInstanceOf(ChatGptPlanProvider.class));
    }

    private final WebApplicationContextRunner enabled = runner.withPropertyValues("onno.agent.enabled=true");

    @Test
    void blankSettingsLeaveTheIntegrationDisabled() {
        runner.withPropertyValues("OPENAI_API_KEY=", "onno.agent.openai.host-id=").run(context -> {
            assertThat(context).doesNotHaveBean(AgentController.class);
            assertThat(context).doesNotHaveBean(AgentConnectionController.class);
        });
    }

    @Test
    void anApiKeyEnablesTheAgentWithoutConfiguringChatGptSignIn() {
        enabled.withPropertyValues("OPENAI_API_KEY=test-key", "onno.agent.openai.host-id=").run(context -> {
            assertThat(context).hasSingleBean(AgentController.class);
            assertThat(context).doesNotHaveBean(AgentConnectionController.class);
            assertThat(status(context.getBean(AgentController.class))).isEqualTo(AgentProvider.Status.SERVER_KEY.withWorkspace(null));
        });
    }

    @Test
    void aServerKeyTakesPrecedenceAndAnUnsetKeyUsesChatGpt() {
        enabled.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=test-key").run(context -> {
            assertThat(status(context.getBean(AgentController.class))).isEqualTo(AgentProvider.Status.SERVER_KEY.withWorkspace(null));
        });
        enabled.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=").run(context -> {
            var status = status(context.getBean(AgentController.class));
            assertThat(status.authentication()).isEqualTo("sign-in");
            assertThat(status.ready()).isFalse();
        });
    }

    @Test
    void aCompatibleEndpointTakesPrecedenceOverTheExistingModes() {
        enabled.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=test-key",
                "onno.agent.base-url=https://example.invalid/v1/openai/",
                "onno.agent.api-key=fixture-key", "onno.agent.model=fixture-model").run(context -> {
            var provider = context.getBean(AgentProvider.class);
            assertThat(provider).isInstanceOf(ChatCompletionsProvider.class);
            assertThat(provider.models(null, "alice")).extracting(AgentProvider.Model::id)
                    .containsExactly("fixture-model");
            assertThat(status(context.getBean(AgentController.class)))
                    .isEqualTo(AgentProvider.Status.SERVER_KEY.withWorkspace(null));
        });
    }

    @Test
    void permissionsAskUnlessTheApplicationSaysOtherwise() {
        assertThat(new AgentPermissions(Level.ASK, Level.ASK, Level.ASK, Level.ASK)).isEqualTo(AgentPermissions.ASK);
        // An unquoted "off" in YAML arrives as false.
        enabled.withPropertyValues("OPENAI_API_KEY=test-key", "onno.agent.permissions.save=automatic", "onno.agent.permissions.delete=false").run(context ->
                assertThat(context.getBean(AgentProperties.class).permissions().limit())
                        .isEqualTo(new AgentPermissions(Level.AUTOMATIC, Level.ASK, Level.OFF, Level.ASK)));
    }

    @Test
    void aCompatibleEndpointRequiresItsOwnKey() {
        enabled.withPropertyValues("onno.agent.base-url=https://example.invalid/v1",
                "OPENAI_API_KEY=other-key", "onno.agent.model=fixture-model").run(context ->
                assertThat(context.getStartupFailure()).hasRootCauseMessage(
                        "onno.agent.api-key is required when onno.agent.base-url is set"));
    }

    @Test
    void documentedEnvironmentVariablesConfigureTheChat() {
        java.util.Map<String, Object> variables = java.util.Map.of("ONNO_AGENT_ENABLED", "true",
                "ONNO_AGENT_BASE_URL", "https://example.invalid/v1", "ONNO_AGENT_API_KEY", "fixture-key",
                "ONNO_AGENT_MODEL", "fixture-model", "ONNO_AGENT_REQUESTS_PER_DAY", "5",
                "ONNO_AGENT_OPENAI_HOST_ID", "40a2e8e4-8e7c-49cc-ae8d-a3ad04e6aa56");
        runner.withInitializer(context -> context.getEnvironment().getPropertySources().addFirst(
                new org.springframework.core.env.SystemEnvironmentPropertySource("test-systemEnvironment", variables)))
                .run(context -> {
                    assertThat(context.getBean(AgentProvider.class)).isInstanceOf(ChatCompletionsProvider.class);
                    var properties = context.getBean(AgentProperties.class);
                    assertThat(properties.requestsPerDay()).isEqualTo(5);
                    assertThat(properties.openai().hostId()).isNotNull();
                });
    }

    private static AgentProvider.Status status(AgentController controller) {
        return controller.status(() -> "alice", new org.springframework.mock.web.MockHttpServletRequest()).getBody();
    }
}
