package su.onno.auth.agent;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import su.onno.agent.spi.AgentPermissions;
import su.onno.agent.spi.AgentPermissions.Level;

import java.util.UUID;

/**
 * The experimental agent chat and background runtime.
 *
 * @param enabled Allow signed-in users to chat on a server-side provider key. Off by default, so a key that merely exists in the environment is never spent.
 * @param backgroundEnabled Enable AgentRuntime for application jobs using a server-side provider key. Independent of chat. Each run needs a named service identity and an explicit set of allowed lookups.
 * @param baseUrl Base URL of a Chat Completions-compatible provider, without `/chat/completions`. Takes precedence over the OpenAI settings.
 * @param apiKey Server-side key for the provider at `onno.agent.base-url`.
 * @param model Model id sent to the provider at `onno.agent.base-url`.
 * @param requestsPerMinute Messages per chat user or runs per background identity per UTC minute on a server-side key, counted separately per application instance. 0 means no limit.
 * @param requestsPerDay Messages per chat user or runs per background identity per UTC day on a server-side key, counted separately per application instance. 0 means no limit.
 * @param workspaceAccess Let the assistant use application lookups and screen context, sent to the AI provider. Changes depend on `onno.agent.permissions` and the user. `false` keeps chat and background runs to plain text without tools.
 * @param permissions The most a user can let the assistant do.
 * @param openai OpenAI settings.
 */
@ConfigurationProperties("onno.agent")
record AgentProperties(@DefaultValue("false") boolean enabled, @DefaultValue("false") boolean backgroundEnabled,
                       String baseUrl, String apiKey, String model,
                       @DefaultValue("0") int requestsPerMinute, @DefaultValue("0") int requestsPerDay,
                       @DefaultValue("true") boolean workspaceAccess,
                       @DefaultValue Permissions permissions, @DefaultValue OpenAi openai) {

    /**
     * The limit for each kind of action; users choose up to it in the chat, starting at `ask`. Their own rights always apply.
     *
     * @param save Create and change records. `off`: never. `ask`: the user confirms what the assistant prepared. `automatic`: the user may also let it act without asking; text in a record or an attached file can then mislead it with nobody checking.
     * @param post Post and unpost documents: `off`, `ask` or `automatic`, as for `onno.agent.permissions.save`.
     * @param delete Delete records and restore deleted ones: `off`, `ask` or `automatic`, as for `onno.agent.permissions.save`.
     * @param commands Run application commands and local component actions. Supports `off`, `ask` or `automatic`, as for `onno.agent.permissions.save`. These actions cannot be undone from the chat.
     */
    record Permissions(@DefaultValue("ask") Level save, @DefaultValue("ask") Level post, @DefaultValue("ask") Level delete,
                       @DefaultValue("ask") Level commands) {
        AgentPermissions limit() {
            return new AgentPermissions(save, post, delete, commands);
        }
    }

    /**
     * @param hostId Stable UUID of this installation. Set it to let users connect their own ChatGPT account when no server-side key is configured.
     * @param apiKey Server-side OpenAI API key. Falls back to the `OPENAI_API_KEY` environment variable.
     * @param model Responses-compatible model used with the API key. Falls back to `OPENAI_MODEL`, then `gpt-6.1-terra`.
     */
    record OpenAi(UUID hostId, String apiKey, String model) {
    }
}
