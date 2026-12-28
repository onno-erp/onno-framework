package su.onno.auth.agent;

import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpStatus;
import su.onno.agent.spi.AgentTool;

import java.io.Serializable;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.function.Function;

import static su.onno.auth.agent.AgentHttp.failure;

final class ChatGptPlanProvider implements AgentProvider {
    private static final String OFFERED = ChatGptPlanProvider.class.getName() + ".models";
    private static final Duration OFFERED_FOR = Duration.ofMinutes(5);

    private final OpenAiChatGptOAuth oauth;
    private final OpenAiResponses responses;

    ChatGptPlanProvider(OpenAiChatGptOAuth oauth, OpenAiResponses responses) {
        this.oauth = oauth;
        this.responses = responses;
    }

    @Override
    public boolean usesServerKey() { return false; }

    @Override
    public Status status(HttpSession session, String owner) {
        return oauth.status(session, owner);
    }

    @Override
    public List<Model> models(HttpSession session, String owner) {
        var models = withAccess(session, owner, responses::planModels);
        session.setAttribute(OFFERED, new Offered(oauth.status(session, owner).email(), Instant.now(), models));
        return models;
    }

    /** The plan's models as last listed, so that not every message waits for the list first. */
    private List<Model> offered(HttpSession session, String owner) {
        if (session != null && session.getAttribute(OFFERED) instanceof Offered offered && offered.account() != null
                && offered.account().equals(oauth.status(session, owner).email())
                && offered.at().plus(OFFERED_FOR).isAfter(Instant.now())) {
            return offered.models();
        }
        return models(session, owner);
    }

    private record Offered(String account, Instant at, List<Model> models) implements Serializable {}

    @Override
    public Exchange open(HttpSession session, String owner, List<AgentController.Message> context,
                         AgentController.Send input, String instructions, List<AgentTool> tools) {
        var model = AgentProvider.chooseModel(offered(session, owner), input.model());
        var access = new OpenAiResponses.Access() {
            @Override
            public <T> T with(Function<String, T> request) {
                return withAccess(session, owner, request);
            }
        };
        return responses.open(access, context, model, input.effort(), instructions, tools, null);
    }

    private <T> T withAccess(HttpSession session, String owner, Function<String, T> operation) {
        if (session == null) throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
        String token = oauth.accessToken(session, owner, null);
        try {
            return operation.apply(token);
        } catch (OpenAiResponses.RejectedToken rejected) {
            String renewed = oauth.accessToken(session, owner, token);
            try {
                return operation.apply(renewed);
            } catch (OpenAiResponses.RejectedToken rejectedAgain) {
                oauth.forgetRejectedToken(session, owner, renewed);
                throw failure(HttpStatus.CONFLICT, "agent.error.reconnect");
            }
        }
    }
}
