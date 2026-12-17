package su.onno.auth.aiagent;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;
import java.util.Map;

import static su.onno.auth.aiagent.AiAgentHttp.noStore;
import static su.onno.auth.aiagent.AiAgentHttp.owner;

@RestController
@RequestMapping("/api/auth/chatgpt")
final class ChatGptConnectionController {
    private final OpenAiChatGptOAuth oauth;

    ChatGptConnectionController(OpenAiChatGptOAuth oauth) {
        this.oauth = oauth;
    }

    @GetMapping
    ResponseEntity<OpenAiChatGptOAuth.Status> status(HttpServletRequest request, Principal principal) {
        return noStore(oauth.status(request.getSession(false), owner(principal)));
    }

    @PostMapping("/attempt")
    ResponseEntity<Start> start(Principal principal, HttpServletRequest request) {
        String owner = owner(principal);
        return noStore(new Start(oauth.start(request.getSession(), owner)));
    }

    @PostMapping("/callback")
    ResponseEntity<OpenAiChatGptOAuth.Status> finish(
            Principal principal, HttpServletRequest request, @RequestBody Callback input) {
        return noStore(oauth.finish(request.getSession(false), owner(principal), input.url()));
    }

    @DeleteMapping
    ResponseEntity<Void> disconnect(HttpServletRequest request, Principal principal) {
        owner(principal);
        oauth.disconnect(request.getSession(false));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(AiAgentHttp.Failure.class)
    ResponseEntity<Map<String, String>> reportFailure(AiAgentHttp.Failure failure) {
        return failure.response();
    }

    record Callback(String url) {}
    record Start(String authorizeUrl) {}
}
