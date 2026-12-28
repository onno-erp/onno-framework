package su.onno.auth.agent;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.util.UUID;

/**
 * The experimental agent chat.
 *
 * @param enabled Allow signed-in users to chat on a server-side provider key. Off by default, so a key that merely exists in the environment is never spent.
 * @param baseUrl Base URL of a Chat Completions-compatible provider, without `/chat/completions`. Takes precedence over the OpenAI settings.
 * @param apiKey Server-side key for the provider at `onno.agent.base-url`.
 * @param model Model id sent to the provider at `onno.agent.base-url`.
 * @param requestsPerMinute Messages each user may send per UTC minute on a server-side key, counted per application instance. 0 means no limit.
 * @param requestsPerDay Messages each user may send per UTC day on a server-side key, counted per application instance. 0 means no limit.
 * @param workspaceAccess Let the assistant look things up in the application and open screens for the user. It reads exactly what the signed-in user may read, changes nothing, and what it reads is sent to the AI provider. `false` keeps the chat to plain text.
 * @param openai OpenAI settings.
 */
@ConfigurationProperties("onno.agent")
record AgentProperties(@DefaultValue("false") boolean enabled, String baseUrl, String apiKey, String model,
                       @DefaultValue("0") int requestsPerMinute, @DefaultValue("0") int requestsPerDay,
                       @DefaultValue("true") boolean workspaceAccess,
                       @DefaultValue OpenAi openai) {

    /**
     * @param hostId Stable UUID of this installation. Set it to let users connect their own ChatGPT account when no server-side key is configured.
     * @param apiKey Server-side OpenAI API key. Falls back to the `OPENAI_API_KEY` environment variable.
     * @param model Responses-compatible model used with the API key. Falls back to `OPENAI_MODEL`, then `gpt-6.1-terra`.
     */
    record OpenAi(UUID hostId, String apiKey, String model) {
    }
}
