package su.onno.auth.agent;

import org.springframework.util.MultiValueMap;

import java.io.Serializable;
import java.time.Instant;
import java.util.List;

/**
 * The AI service behind the agent chat: how a user signs in to it and how it answers.
 *
 * <p>Sign-in is an OAuth authorization-code flow with PKCE that ends on {@link #redirectUri()}.
 * Nothing listens there: the user pastes the address they land on back into Onno, which checks
 * the state and hands the parameters to {@link #connect}. The controllers own the session, the
 * attempt and the chat history; a provider only talks to its service.
 */
interface AgentProvider {

    /** The name users know the service by, shown as "Connect {provider}". */
    String name();

    /** Where the provider sends the browser after sign-in; a pasted address must start with it. */
    String redirectUri();

    /** The sign-in page for one attempt. */
    String authorizeUrl(String state, String nonce, String codeChallenge);

    /**
     * Exchanges a pasted sign-in result whose state already matched.
     *
     * @throws AgentFailure when the address is not a usable sign-in result or the exchange fails
     */
    Credentials connect(MultiValueMap<String, String> callback, String nonce, String codeVerifier);

    /**
     * Renews expired credentials.
     *
     * @throws Expired when the user must sign in again
     */
    Credentials refresh(Credentials current);

    /** @throws RejectedToken when the service no longer accepts the access token */
    List<Model> models(String accessToken);

    /** @throws RejectedToken when the service no longer accepts the access token */
    String reply(String accessToken, List<Message> context, String model, String effort, String instructions);

    /**
     * A signed-in account. {@code client} is the provider's client id for this connection, when
     * it registers one per sign-in.
     */
    record Credentials(String email, String client, String accessToken, String refreshToken, Instant expiresAt)
            implements Serializable {}

    record Model(String id, String label, List<String> efforts, String defaultEffort, boolean preferred) {}

    record Message(String role, String text) implements Serializable {}

    /** The service turned the access token down; the caller refreshes once and retries. */
    final class RejectedToken extends RuntimeException {
        RejectedToken() {
            super(null, null, false, false);
        }
    }

    /** The refresh token is no longer valid; the user has to sign in again. */
    final class Expired extends RuntimeException {
        Expired() {
            super(null, null, false, false);
        }
    }
}
