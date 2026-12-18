package su.onno.auth.aiagent;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;

class AiAgentConfigurationTest {
    private static final String CHATGPT_HOST = "onno.auth.chatgpt.host-id=40a2e8e4-8e7c-49cc-ae8d-a3ad04e6aa56";

    private final WebApplicationContextRunner runner = new WebApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(ChatGptConnectionConfiguration.class, AiAgentConfiguration.class));

    @Test
    void serverCredentialsAloneDoNotEnableChat() {
        runner.withPropertyValues("OPENAI_API_KEY=test-key", "ONNO_AGENT_BASE_URL=https://example.invalid",
                "onno.auth.chatgpt.host-id=").run(context -> assertThat(context).doesNotHaveBean(AiAgentController.class));
        runner.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=test-key").run(context ->
                assertThat(context.getBean(AiAgentProvider.class)).isInstanceOf(ChatGptPlanProvider.class));
    }

    private final WebApplicationContextRunner enabled = runner.withPropertyValues("ONNO_AGENT_ENABLED=true");

    @Test
    void blankSettingsLeaveTheIntegrationDisabled() {
        runner.withPropertyValues("OPENAI_API_KEY=", "onno.auth.chatgpt.host-id=").run(context -> {
            assertThat(context).doesNotHaveBean(AiAgentController.class);
            assertThat(context).doesNotHaveBean(ChatGptConnectionController.class);
        });
    }

    @Test
    void anApiKeyEnablesTheAgentWithoutConfiguringChatGptSignIn() {
        enabled.withPropertyValues("OPENAI_API_KEY=test-key", "onno.auth.chatgpt.host-id=").run(context -> {
            assertThat(context).hasSingleBean(AiAgentController.class);
            assertThat(context).doesNotHaveBean(ChatGptConnectionController.class);
            assertThat(status(context.getBean(AiAgentController.class))).isEqualTo(new AiAgentProvider.Status("api-key", true));
        });
    }

    @Test
    void aServerKeyTakesPrecedenceAndAnUnsetKeyUsesChatGpt() {
        enabled.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=test-key").run(context -> {
            assertThat(status(context.getBean(AiAgentController.class))).isEqualTo(new AiAgentProvider.Status("api-key", true));
        });
        enabled.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=").run(context -> {
            assertThat(status(context.getBean(AiAgentController.class))).isEqualTo(new AiAgentProvider.Status("chatgpt", false));
        });
    }

    @Test
    void aCompatibleEndpointTakesPrecedenceOverTheExistingModes() {
        enabled.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=test-key",
                "ONNO_AGENT_BASE_URL=https://example.invalid/v1/openai/",
                "ONNO_AGENT_API_KEY=fixture-key", "ONNO_AGENT_MODEL=fixture-model").run(context -> {
            var provider = context.getBean(AiAgentProvider.class);
            assertThat(provider).isInstanceOf(ChatCompletionsProvider.class);
            assertThat(provider.models(null, "alice")).extracting(AiAgentProvider.Model::id)
                    .containsExactly("fixture-model");
            assertThat(status(context.getBean(AiAgentController.class)))
                    .isEqualTo(new AiAgentProvider.Status("api-key", true));
        });
    }

    @Test
    void aCompatibleEndpointRequiresItsOwnKey() {
        enabled.withPropertyValues("ONNO_AGENT_BASE_URL=https://example.invalid/v1",
                "OPENAI_API_KEY=other-key", "ONNO_AGENT_MODEL=fixture-model").run(context ->
                assertThat(context.getStartupFailure()).hasRootCauseMessage(
                        "ONNO_AGENT_API_KEY is required when ONNO_AGENT_BASE_URL is set"));
    }

    private static AiAgentProvider.Status status(AiAgentController controller) {
        return controller.status(() -> "alice", new org.springframework.mock.web.MockHttpServletRequest()).getBody();
    }
}
