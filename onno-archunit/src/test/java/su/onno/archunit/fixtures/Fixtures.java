package su.onno.archunit.fixtures;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import su.onno.access.AccessSubject;
import su.onno.model.CatalogObject;
import su.onno.model.DocumentObject;
import su.onno.model.HierarchicalCatalogObject;
import su.onno.model.TabularSectionRow;
import su.onno.posting.PostingService;
import su.onno.process.ProcessActor;
import su.onno.query.KeysetWindow;
import su.onno.repository.CatalogRepository;
import su.onno.types.Ref;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;

/** Small compliant and violating classes for {@code OnnoRulesTest}; never instantiated. */
public final class Fixtures {
    private Fixtures() {
    }

    // --- domain --------------------------------------------------------------------------------

    public static class Product extends CatalogObject {
    }

    public static class Category extends HierarchicalCatalogObject<Category> {
    }

    public static class SpringAwareCategory extends HierarchicalCatalogObject<SpringAwareCategory> {
        ApplicationContext context;
    }

    public interface ProductRepository extends CatalogRepository<Product> {
    }

    public static class GoodLine extends TabularSectionRow {
        Ref<Product> product;
        List<GoodLine> children;
    }

    public static class EmbeddedProductLine extends TabularSectionRow {
        Product product;
    }

    public static class EmbeddedProductList extends DocumentObject {
        List<Product> products;
        Map<String, Product[]> byCode;
    }

    public static class SpringAwareOrder extends DocumentObject {
        ApplicationContext context;
    }

    // --- posting -------------------------------------------------------------------------------

    @Service
    public static class SavesThenPosts {
        PostingService posting;

        @Transactional
        public void save(DocumentObject document) {
        }

        public void post(DocumentObject document) {
            posting.post(document);
        }

        @Transactional(propagation = Propagation.NOT_SUPPORTED)
        public void postSuspended(DocumentObject document) {
            posting.repost(document);
        }
    }

    @Service
    public static class PostsInsideTransaction {
        PostingService posting;

        @Transactional
        public void saveAndPost(DocumentObject document) {
            posting.post(document);
        }
    }

    @Service
    @Transactional
    public static class TransactionalClassPostsInLambda {
        PostingService posting;

        public void postAll(List<DocumentObject> documents) {
            documents.forEach(d -> posting.unpost(d));
        }
    }

    @Service
    public static class DelegatesPosting {
        @Autowired
        PostingHelper helper;

        @Transactional
        public void saveAndPost(DocumentObject document) {
            delegate(document);
        }

        private void delegate(DocumentObject document) {
            helper.post(document);
        }

        @Transactional
        public void postAcrossBoundary(DocumentObject document) {
            helper.postSuspended(document);
        }

        @Transactional
        public void postThroughNewObject(DocumentObject document) {
            PostingHelper local = new PostingHelper();
            local.posting = helper.posting;
            local.postSuspended(document);
        }
    }

    @Service
    public static class PostingReceivers {
        @Autowired
        PostingHelper bean;
        private final PostingHelper constructorBean;
        private final PostingHelper constructed = new PostingHelper();

        public PostingReceivers(PostingHelper constructorBean) {
            this.constructorBean = constructorBean;
        }

        @Transactional
        public void throughField(DocumentObject document) {
            constructed.postSuspended(document);
        }

        @Transactional
        public void throughFactory(DocumentObject document) {
            makeHelper().postSuspended(document);
        }

        @Transactional
        public void throughParameter(DocumentObject document) {
            delegate(new PostingHelper(), document);
        }

        @Transactional
        public void throughSupplier(DocumentObject document) {
            Supplier<PostingHelper> supplier = PostingHelper::new;
            supplier.get().postSuspended(document);
        }

        @Transactional
        public void throughLocalAlias(DocumentObject document) {
            new PostingHelper();
            PostingHelper alias = bean;
            alias.postSuspended(document);
        }

        @Transactional
        public void throughBeanReference(List<DocumentObject> documents) {
            documents.forEach(bean::postSuspended);
        }

        @Transactional
        public void throughConstructorInjection(DocumentObject document) {
            constructorBean.postSuspended(document);
        }

        private PostingHelper makeHelper() {
            return new PostingHelper();
        }

        private void delegate(PostingHelper helper, DocumentObject document) {
            helper.postSuspended(document);
        }
    }

    public interface PostingPort {
        void post(DocumentObject document);
    }

    public static class PostingPortImpl implements PostingPort {
        PostingService posting;

        @Override
        public void post(DocumentObject document) {
            posting.post(document);
        }
    }

    public interface DefaultPostingPort extends PostingPort {
        PostingService posting();

        @Override
        default void post(DocumentObject document) {
            posting().post(document);
        }
    }

    public static class DefaultPostingCaller {
        PostingPort port;

        @Transactional
        public void throughDefault(DocumentObject document) {
            port.post(document);
        }
    }

    public static class BasePosting {
        void post(DocumentObject document) {
        }
    }

    public static class SubPosting extends BasePosting {
        PostingService posting;

        @Override
        void post(DocumentObject document) {
            posting.post(document);
        }

        @Transactional
        public void explicitSuper(DocumentObject document) {
            super.post(document);
        }
    }

    public static class IndirectPosting {
        PostingPort port;
        BasePosting base;
        PostingService posting;

        @Transactional
        public void throughInterface(DocumentObject document) {
            port.post(document);
        }

        @Transactional
        public void throughOverride(DocumentObject document) {
            base.post(document);
        }

        @Transactional
        public void throughHelperReference(List<DocumentObject> documents) {
            documents.forEach(this::helperPost);
        }

        @Transactional
        public void throughPostingReference(List<DocumentObject> documents) {
            documents.forEach(posting::post);
        }

        private void helperPost(DocumentObject document) {
            posting.post(document);
        }
    }

    @Service
    public static class PostingHelper {
        PostingService posting;

        public void post(DocumentObject document) {
            posting.post(document);
        }

        @Transactional(propagation = Propagation.NOT_SUPPORTED)
        public void postSuspended(DocumentObject document) {
            post(document);
        }

        @Transactional
        public void selfInvokesSuspension(DocumentObject document) {
            postSuspended(document);
        }

        @Transactional
        public void recursivelyChecks(int remaining) {
            if (remaining > 0) recursivelyChecks(remaining - 1);
        }
    }

    // --- controllers ---------------------------------------------------------------------------

    @RestController
    public static class RepositoryController {
        ProductRepository products;

        @GetMapping("/products/{id}")
        public Object one() {
            return products.findAll();
        }
    }

    @org.springframework.stereotype.Controller
    public static class PlainController {
        ProductRepository products;
    }

    @RestController
    public static class PostingController {
        PostingService posting;
    }

    @RestController
    public static class PagedController {
        @GetMapping("/products")
        public KeysetWindow.Page<Product> page() {
            return null;
        }

        @GetMapping("/file")
        public byte[] file() {
            return null;
        }

        @GetMapping("/one")
        public ResponseEntity<Product> one() {
            return null;
        }
    }

    @RestController
    public static class BareListController {
        @GetMapping("/all")
        public List<Product> all() {
            return null;
        }

        @RequestMapping(path = "/wrapped", method = RequestMethod.GET)
        public ResponseEntity<List<Product>> wrapped() {
            return null;
        }
    }

    // --- keyset windows ------------------------------------------------------------------------

    public static class Lists {
        KeysetWindow.Page<String> page(String cursor, int limit) {
            return null;
        }

        public List<String> all() {
            return KeysetWindow.drain(c -> page(c, KeysetWindow.MAX_LIMIT));
        }

        public KeysetWindow.Page<String> window(String cursor) {
            return page(cursor, 100);
        }

        public List<String> followsCursorByHand() {
            List<String> all = new java.util.ArrayList<>();
            String cursor = null;
            do {
                KeysetWindow.Page<String> page = page(cursor, KeysetWindow.MAX_LIMIT);
                all.addAll(page.rows());
                cursor = page.nextCursor();
            } while (cursor != null);
            return all;
        }

        public List<String> firstWindowOnly() {
            return page(null, KeysetWindow.MAX_LIMIT).rows();
        }
    }

    public static class DelegatingLists {
        Lists lists;

        public List<String> all() {
            return lists.all();
        }

        public List<String> followsCursorByHand() {
            return lists.followsCursorByHand();
        }

        public List<String> incomplete() {
            return List.copyOf(pageRows());
        }

        private java.util.Collection<String> pageRows() {
            return lists.window(null).rows();
        }
    }

    public interface ListPort {
        Collection<String> fetch();
    }

    public static class ListPortImpl implements ListPort {
        Lists lists;

        @Override
        public Collection<String> fetch() {
            return lists.window(null).rows();
        }
    }

    public static class IndirectLists {
        Lists lists;
        ListPort port;

        public List<String> throughInterface() {
            return List.copyOf(port.fetch());
        }

        public List<String> throughRowsReference() {
            return Optional.of(lists.window(null)).map(KeysetWindow.Page::rows).orElseThrow();
        }

        public List<String> throughInlineLambda() {
            return Optional.of(lists.window(null)).map(page -> page.rows()).orElseThrow();
        }

        public List<Deferred> registersWindowReaders() {
            return List.of(register(() -> lists.window(null).rows()), register(lists.window(null)::rows));
        }

        private Deferred register(Supplier<List<String>> reader) {
            return wrap(reader);
        }

        private Deferred wrap(Supplier<List<String>> reader) {
            return new Deferred(() -> reader.get());
        }

        record Deferred(Supplier<List<String>> read) {
        }

        @SuppressWarnings("unchecked")
        public List<String> throughEnvelope() {
            return (List<String>) envelope().get("rows");
        }

        private Map<String, Object> envelope() {
            return su.onno.service.KeysetWindow.envelope(lists.window(null));
        }

        public List<String> throughMetadata() {
            return List.copyOf(checksMetadata());
        }

        private Collection<String> checksMetadata() {
            var page = lists.window(null);
            if (page.hasMore()) {
                System.out.println(page.nextCursor());
            }
            return page.rows();
        }

        public List<String> throughUnusedDrain() {
            return List.copyOf(discardsDrain());
        }

        private Collection<String> discardsDrain() {
            KeysetWindow.drain(lists::window);
            return lists.window(null).rows();
        }

        public List<String> throughCursorLoop() {
            return List.copyOf(collectsPages());
        }

        public List<String> fetchesFirstPageBeforeLoop() {
            List<String> result = new ArrayList<>();
            var page = lists.window(null);
            while (true) {
                result.addAll(page.rows());
                if (!page.hasMore()) return result;
                page = lists.window(page.nextCursor());
            }
        }

        private Collection<String> collectsPages() {
            List<String> result = new ArrayList<>();
            String cursor = null;
            do {
                var page = lists.window(cursor);
                result.addAll(page.rows());
                if (!page.hasMore()) {
                    break;
                }
                cursor = page.nextCursor();
            } while (cursor != null);
            return result;
        }
    }

    public static class PrefetchedLists {
        Lists lists;

        public List<String> collectsFirstPageAndThenContinues() {
            List<String> result = new ArrayList<>();
            var page = lists.window(null);
            result.addAll(page.rows());
            while (page.hasMore() && page.nextCursor() != null) {
                page = lists.window(page.nextCursor());
                result.addAll(page.rows());
            }
            return result;
        }

        public List<String> readsOnlyFirstPage() {
            var page = lists.window(null);
            var result = page.rows();
            while (page.hasMore() && page.nextCursor() != null) {
                page = lists.window(page.nextCursor());
            }
            return result;
        }

        public List<String> rereadsFirstPageWhileAdvancingAnother() {
            List<String> result = new ArrayList<>();
            var first = lists.window(null);
            var page = first;
            while (page.hasMore() && page.nextCursor() != null) {
                page = lists.window(page.nextCursor());
                result.addAll(first.rows());
            }
            return result;
        }
    }

    // --- process actors ------------------------------------------------------------------------

    public static class LegacyProcessStarter {
        @SuppressWarnings("deprecation")
        public ProcessActor actor(String username) {
            return new ProcessActor(username, Set.of("MANAGER"));
        }
    }

    public static class SubjectProcessStarter {
        public ProcessActor actor(AccessSubject subject) {
            return ProcessActor.from(subject);
        }

        public ProcessActor background() {
            return ProcessActor.system();
        }
    }

    // --- HTTP exceptions -----------------------------------------------------------------------

    @Service
    public static class HttpThrowingService {
        public void missing() {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Not found");
        }
    }

    @RestController
    public static class HttpThrowingController {
        @GetMapping("/missing")
        public void missing() {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Not found");
        }
    }

    public static class HttpCatchingAdapter {
        public String unwrap(Throwable error) {
            return error instanceof ResponseStatusException status ? status.getReason() : error.getMessage();
        }
    }
}
