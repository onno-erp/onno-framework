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
    void blankSettingsLeaveTheIntegrationDisabled() {
        runner.withPropertyValues("OPENAI_API_KEY=", "onno.auth.chatgpt.host-id=").run(context -> {
            assertThat(context).doesNotHaveBean(AiAgentController.class);
            assertThat(context).doesNotHaveBean(ChatGptConnectionController.class);
        });
    }

    @Test
    void anApiKeyEnablesTheAgentWithoutConfiguringChatGptSignIn() {
        runner.withPropertyValues("OPENAI_API_KEY=test-key", "onno.auth.chatgpt.host-id=").run(context -> {
            assertThat(context).hasSingleBean(AiAgentController.class);
            assertThat(context).doesNotHaveBean(ChatGptConnectionController.class);
            assertThat(status(context.getBean(AiAgentController.class))).isEqualTo(new AiAgentProvider.Status("api-key", true));
        });
    }

    @Test
    void aServerKeyTakesPrecedenceAndAnUnsetKeyUsesChatGpt() {
        runner.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=test-key").run(context -> {
            assertThat(status(context.getBean(AiAgentController.class))).isEqualTo(new AiAgentProvider.Status("api-key", true));
        });
        runner.withPropertyValues(CHATGPT_HOST, "OPENAI_API_KEY=").run(context -> {
            assertThat(status(context.getBean(AiAgentController.class))).isEqualTo(new AiAgentProvider.Status("chatgpt", false));
        });
    }

    private static AiAgentProvider.Status status(AiAgentController controller) {
        return controller.status(() -> "alice", new org.springframework.mock.web.MockHttpServletRequest()).getBody();
    }
}
