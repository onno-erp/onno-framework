package su.onno.auth.chatgpt;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.WebUtils;
import su.onno.query.KeysetWindow;

import java.io.Serializable;
import java.security.Principal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;

import static su.onno.auth.chatgpt.ChatGptConnectionController.failure;
import static su.onno.auth.chatgpt.ChatGptConnectionController.noStore;
import static su.onno.auth.chatgpt.ChatGptConnectionController.owner;

@RestController
@RequestMapping("/api/auth/chatgpt")
final class ChatGptChatController {
    private static final String HISTORY = ChatGptChatController.class.getName() + ".history";
    private static final int MAX_CONVERSATIONS = 30;
    private static final int MAX_MESSAGES = 100;
    private static final int CONTEXT_MESSAGES = 24;
    private static final int MAX_INPUT_LENGTH = 8000;

    private final ChatGptConnectionController connection;
    private final ChatGptResponses responses;

    ChatGptChatController(ChatGptConnectionController connection, ChatGptResponses responses) {
        this.connection = connection;
        this.responses = responses;
    }

    @GetMapping("/models")
    ResponseEntity<KeysetWindow.Page<ChatGptResponses.Model>> models(Principal principal, HttpServletRequest request) {
        var rows = withAccess(session(request), owner(principal), responses::models);
        return noStore(new KeysetWindow.Page<>(rows, null, false));
    }

    @GetMapping("/conversations")
    ResponseEntity<KeysetWindow.Page<Summary>> list(Principal principal, HttpServletRequest request) {
        String owner = owner(principal);
        HttpSession session = request.getSession(false);
        if (session == null) return noStore(new KeysetWindow.Page<>(List.of(), null, false));
        synchronized (WebUtils.getSessionMutex(session)) {
            List<Summary> rows = history(session, owner).conversations().sequencedValues().reversed().stream()
                    .filter(chat -> !chat.sending() || !chat.messages().isEmpty())
                    .map(chat -> new Summary(chat.id(), chat.title(), chat.updatedAt())).toList();
            return noStore(new KeysetWindow.Page<>(rows, null, false));
        }
    }

    @PostMapping("/conversations")
    ResponseEntity<Details> create(Principal principal, HttpServletRequest request) {
        String owner = owner(principal);
        HttpSession session = request.getSession();
        synchronized (WebUtils.getSessionMutex(session)) {
            History history = history(session, owner);
            var chat = newConversation(history);
            save(session, history, chat);
            return noStore(chat.details());
        }
    }

    @GetMapping("/conversations/{id}")
    ResponseEntity<Details> read(Principal principal, HttpServletRequest request, @PathVariable UUID id) {
        String owner = owner(principal);
        HttpSession session = session(request);
        synchronized (WebUtils.getSessionMutex(session)) {
            return noStore(find(history(session, owner), id).details());
        }
    }

    @DeleteMapping("/conversations/{id}")
    ResponseEntity<Void> delete(Principal principal, HttpServletRequest request, @PathVariable UUID id) {
        String owner = owner(principal);
        HttpSession session = session(request);
        synchronized (WebUtils.getSessionMutex(session)) {
            History history = history(session, owner);
            if (find(history, id).sending()) throw failure(HttpStatus.CONFLICT, "chatgpt.error.sending");
            remove(session, history, id);
        }
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/conversations/messages")
    ResponseEntity<Details> sendFirst(Principal principal, HttpServletRequest request, @RequestBody Send input) {
        return sendMessage(request.getSession(), owner(principal), null, input);
    }

    @PostMapping("/conversations/{id}/messages")
    ResponseEntity<Details> send(Principal principal, HttpServletRequest request, @PathVariable UUID id,
                                 @RequestBody Send input) {
        return sendMessage(session(request), owner(principal), id, input);
    }

    private ResponseEntity<Details> sendMessage(HttpSession session, String owner, UUID id, Send input) {
        String text = input.text() == null ? "" : input.text().strip();
        if (text.isEmpty() || text.length() > MAX_INPUT_LENGTH) {
            throw failure(HttpStatus.BAD_REQUEST, "chatgpt.error.message");
        }

        String instructions = instructions(input.mode());
        Conversation pending;
        synchronized (WebUtils.getSessionMutex(session)) {
            History history = history(session, owner);
            Conversation current = id == null ? newConversation(history) : find(history, id);
            if (current.sending()) throw failure(HttpStatus.CONFLICT, "chatgpt.error.sending");
            if (current.messages().size() >= MAX_MESSAGES) {
                throw failure(HttpStatus.CONFLICT, "chatgpt.error.messageLimit");
            }
            pending = new Conversation(current.id(), current.title(), current.updatedAt(), current.messages(), true);
            save(session, history, pending);
        }

        try {
            var messages = new ArrayList<>(pending.messages());
            messages.add(new Message("user", text));
            List<Message> context = messages.subList(Math.max(0, pending.messages().size() - CONTEXT_MESSAGES), messages.size());
            String answer = withAccess(session, owner, token -> responses.reply(token, context, input.model(), input.effort(), instructions));
            messages.add(new Message("assistant", answer));
            String title = pending.title().isEmpty() ? title(text) : pending.title();
            var completed = new Conversation(pending.id(), title, Instant.now(), List.copyOf(messages), false);
            synchronized (WebUtils.getSessionMutex(session)) {
                History history = history(session, owner);
                if (!pending.equals(history.conversations().get(pending.id()))) {
                    throw failure(HttpStatus.CONFLICT, "chatgpt.error.conversation");
                }
                save(session, history, completed);
            }
            return noStore(completed.details());
        } finally {
            synchronized (WebUtils.getSessionMutex(session)) {
                History history = history(session, owner);
                if (pending.equals(history.conversations().get(pending.id()))) {
                    if (id == null) remove(session, history, pending.id());
                    else save(session, history, new Conversation(id, pending.title(), pending.updatedAt(), pending.messages(), false));
                }
            }
        }
    }

    @ExceptionHandler(ChatGptConnectionController.ConnectionFailure.class)
    ResponseEntity<Map<String, String>> reportFailure(ChatGptConnectionController.ConnectionFailure failure) {
        return connection.reportFailure(failure);
    }

    private <T> T withAccess(HttpSession session, String owner, Function<String, T> operation) {
        String token = connection.accessToken(session, owner, null);
        try {
            return operation.apply(token);
        } catch (ChatGptResponses.RejectedToken rejected) {
            String renewed = connection.accessToken(session, owner, token);
            try {
                return operation.apply(renewed);
            } catch (ChatGptResponses.RejectedToken rejectedAgain) {
                connection.forgetRejectedToken(session, owner, renewed);
                throw failure(HttpStatus.CONFLICT, "chatgpt.error.reconnect");
            }
        }
    }

    private static HttpSession session(HttpServletRequest request) {
        var session = request.getSession(false);
        if (session == null) throw failure(HttpStatus.NOT_FOUND, "chatgpt.error.conversation");
        return session;
    }

    private static History history(HttpSession session, String owner) {
        var history = (History) session.getAttribute(HISTORY);
        if (history != null && history.owner().equals(owner)) return history;
        return new History(owner, new LinkedHashMap<>());
    }

    private static Conversation find(History history, UUID id) {
        Conversation chat = history.conversations().get(id);
        if (chat == null) throw failure(HttpStatus.NOT_FOUND, "chatgpt.error.conversation");
        return chat;
    }

    private static Conversation newConversation(History history) {
        if (history.conversations().size() >= MAX_CONVERSATIONS) {
            throw failure(HttpStatus.CONFLICT, "chatgpt.error.conversationLimit");
        }
        return new Conversation(UUID.randomUUID(), "", Instant.now(), List.of(), false);
    }

    private static void remove(HttpSession session, History history, UUID id) {
        var updated = new LinkedHashMap<>(history.conversations());
        updated.remove(id);
        session.setAttribute(HISTORY, new History(history.owner(), updated));
    }

    private static void save(HttpSession session, History history, Conversation chat) {
        var updated = new LinkedHashMap<>(history.conversations());
        updated.putLast(chat.id(), chat);
        session.setAttribute(HISTORY, new History(history.owner(), updated));
    }

    private static String title(String text) {
        String firstLine = text.lines().findFirst().orElseThrow().strip();
        int length = firstLine.codePointCount(0, firstLine.length());
        return length <= 60 ? firstLine : firstLine.substring(0, firstLine.offsetByCodePoints(0, 60)) + "…";
    }

    private record History(String owner, LinkedHashMap<UUID, Conversation> conversations) implements Serializable {}
    private record Conversation(UUID id, String title, Instant updatedAt, List<Message> messages, boolean sending) implements Serializable {
        Details details() { return new Details(id, title, updatedAt, messages); }
    }

    private static String instructions(String mode) {
        String behavior = switch (mode == null ? "guided" : mode) {
            case "guided" -> "Guide the user step by step and ask concise clarifying questions when they would change the answer.";
            case "plan" -> "Propose a plan with concrete steps and verification. Keep the answer focused on planning.";
            case "builder" -> "Provide the requested concrete deliverable directly, such as a draft, instructions, or code.";
            default -> throw failure(HttpStatus.BAD_REQUEST, "chatgpt.error.mode");
        };
        return behavior + " You are a text assistant in Onno. You have no tools to read or change the workspace.";
    }

    record Send(String text, String model, String mode, String effort) {}
    record Message(String role, String text) implements Serializable {}
    record Summary(UUID id, String title, Instant updatedAt) {}
    record Details(UUID id, String title, Instant updatedAt, List<Message> messages) {}
}
