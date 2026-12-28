package su.onno.auth.agent;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;

import su.onno.access.WebMutation;

import static su.onno.auth.agent.AgentHttp.noStore;
import static su.onno.auth.agent.AgentHttp.owner;

@RestController
@RequestMapping("/api/agent/connection")
final class AgentConnectionController {
    private final OpenAiChatGptOAuth oauth;

    AgentConnectionController(OpenAiChatGptOAuth oauth) {
        this.oauth = oauth;
    }

    @WebMutation(false)
    @PostMapping("/attempt")
    ResponseEntity<Start> start(Principal principal, HttpServletRequest request) {
        String owner = owner(principal);
        return noStore(new Start(oauth.start(request.getSession(), owner)));
    }

    @WebMutation(false)
    @PostMapping("/callback")
    ResponseEntity<AgentProvider.Status> finish(
            Principal principal, HttpServletRequest request, @RequestBody Callback input) {
        return noStore(oauth.finish(request.getSession(false), owner(principal), input.url()));
    }

    @WebMutation(false)
    @DeleteMapping
    ResponseEntity<Void> disconnect(HttpServletRequest request, Principal principal) {
        oauth.disconnect(request.getSession(false), owner(principal));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(AgentHttp.Failure.class)
    ResponseEntity<ProblemDetail> reportFailure(AgentHttp.Failure failure) {
        return failure.response();
    }

    record Callback(String url) {}
    record Start(String authorizeUrl) {}
}
