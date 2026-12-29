package su.onno.auth.agent;

import jakarta.servlet.http.HttpSession;
import su.onno.agent.spi.AgentTool;

import java.util.List;

/** Only providers authenticated by the application can run without a user's browser session. */
interface ServerAgentProvider extends AgentProvider {
    Exchange open(List<Turn> context, String model, String effort, String instructions, List<AgentTool> tools);

    @Override
    default Exchange open(HttpSession session, String owner, List<Turn> context,
                          AgentController.Send input, String instructions, List<AgentTool> tools) {
        return open(context, input.model(), input.effort(), instructions, tools);
    }

    @Override
    default Status status(HttpSession session, String owner) {
        return Status.SERVER_KEY;
    }
}
