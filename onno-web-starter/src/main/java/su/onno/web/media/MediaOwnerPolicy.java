package su.onno.web.media;

import java.security.Principal;
import java.util.List;
import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;

/** Access adapter for records with a dedicated API, such as CRM conversations. */
public interface MediaOwnerPolicy {
    boolean supports(MediaOwner owner);
    boolean canAccess(MediaOwner owner, AccessSubject subject, Principal principal, AccessMode mode);

    /** Owners of trusted, previously persisted imports which bypassed the HTTP upload endpoint. */
    default List<MediaOwner> owners(String key) { return List.of(); }
}
