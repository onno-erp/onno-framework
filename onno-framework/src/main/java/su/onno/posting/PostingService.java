package su.onno.posting;

import su.onno.model.DocumentObject;

/**
 * Posting operations on documents saved and committed through the ordinary write pipeline.
 * These operations change register movements and posting state, not document attributes or
 * tabular sections, and do not invoke {@code BeforeWriteHandler.beforeWrite()}. The exception is
 * {@link #repost(DocumentObject, Runnable)}, which runs the save it is given.
 */
public class PostingService {

    private final PostingEngine engine;

    public PostingService(PostingEngine engine) {
        this.engine = engine;
    }

    public void post(DocumentObject document) {
        engine.post(document);
    }

    public void repost(DocumentObject document) {
        engine.repost(document);
    }

    /**
     * Saves changed content of a posted document and reposts it in one transaction, so that a refused
     * repost also leaves the stored document as it was: {@code posting.repost(order, () -> orders.save(order))}.
     * Do not call it inside a transaction of your own.
     *
     * @see PostingEngine#repost(DocumentObject, Runnable)
     */
    public void repost(DocumentObject document, Runnable save) {
        engine.repost(document, save);
    }

    public PostingPreview preview(DocumentObject document) {
        return engine.preview(document);
    }

    public void unpost(DocumentObject document) {
        engine.unpost(document);
    }
}
