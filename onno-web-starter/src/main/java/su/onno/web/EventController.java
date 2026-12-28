package su.onno.web;

import su.onno.access.AccessSubject;
import su.onno.service.AccessService;
import su.onno.service.CurrentUserResolver;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.security.Principal;
import java.util.Set;

@RestController
@RequestMapping("/api/events")
public class EventController {

    private final EventPublisher publisher;
    private final AccessService access;
    private final CurrentUserResolver currentUser;

    @Autowired
    public EventController(EventPublisher publisher) {
        this.publisher = publisher;
        this.access = null;
        this.currentUser = null;
    }

    /** @deprecated Use {@link #EventController(EventPublisher)}; identity comes from {@link AccessSubject}. */
    @Deprecated
    public EventController(EventPublisher publisher, AccessService access, CurrentUserResolver currentUser) {
        this.publisher = publisher;
        this.access = access;
        this.currentUser = currentUser;
    }

    @GetMapping(produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events(Principal principal, AccessSubject subject) {
        // Capture the subscriber's read-authorities, permissions, and notification-routing id on the
        // request thread (where the SecurityContext is available). Roles and permissions filter
        // broadcast events (#190); the routing id (identity record id, or username when unlinked)
        // addresses per-user notification events to this viewer's streams.
        if (subject instanceof AccessSubject.User user) {
            String userId = user.signedIn()
                    ? (user.recordId() != null ? user.recordId().toString() : user.username())
                    : null;
            return publisher.subscribe(user, userId, user.username());
        }
        CurrentUserResolver.CurrentUser me = currentUser == null ? null : currentUser.resolve(principal);
        String username = me != null ? me.username() : (access == null ? null : access.username(principal));
        String userId = me != null && me.recordId() != null ? me.recordId() : username;
        Set<String> roles = access == null || username == null ? Set.of() : access.roles(principal);
        AccessSubject resolved = subject != null ? subject : AccessSubject.user(username, roles);
        return publisher.subscribe(resolved, userId, username);
    }
}
