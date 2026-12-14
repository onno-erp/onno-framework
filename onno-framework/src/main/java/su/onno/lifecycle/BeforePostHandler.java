package su.onno.lifecycle;

/**
 * Validates or vetoes posting, re-posting, posting previews and chronological restoration.
 * Keep this hook idempotent and free of external side effects, and avoid mutating persistent
 * {@code @Attribute} or {@code @TabularSection} fields (posting never saves them, and the same
 * instance is passed to {@code AfterPostHandler}/{@code DocumentPostedEvent}; use non-persisted
 * fields if state must be shared with rules or {@code handlePosting}).
 */
public interface BeforePostHandler {

    void beforePost();
}
