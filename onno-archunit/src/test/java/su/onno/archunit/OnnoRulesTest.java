package su.onno.archunit;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.lang.EvaluationResult;
import org.junit.jupiter.api.Test;
import su.onno.archunit.fixtures.Fixtures;
import su.onno.model.AccumulationRecord;
import su.onno.model.CatalogObject;
import su.onno.model.DocumentObject;
import su.onno.model.HierarchicalCatalogObject;
import su.onno.model.InformationRecord;
import su.onno.model.TabularSectionRow;

import static org.assertj.core.api.Assertions.assertThat;

class OnnoRulesTest {

    private static JavaClasses classes(Class<?>... types) {
        return new ClassFileImporter().importClasses(types);
    }

    private static EvaluationResult evaluate(ArchRule rule, Class<?>... types) {
        return rule.evaluate(classes(types));
    }

    @Test
    void postingIsAllowedOutsideTransactionsAndWithSuspendedOnes() {
        assertThat(evaluate(OnnoRules.POSTING_RUNS_OUTSIDE_SPRING_TRANSACTIONS, Fixtures.SavesThenPosts.class)
                .hasViolation()).isFalse();
    }

    @Test
    void postingInsideATransactionalMethodFails() {
        EvaluationResult result = evaluate(OnnoRules.POSTING_RUNS_OUTSIDE_SPRING_TRANSACTIONS,
                Fixtures.PostsInsideTransaction.class);
        assertThat(result.getFailureReport().getDetails()).singleElement().asString()
                .contains("saveAndPost").contains("PostingService.post");
        assertThat(result.getFailureReport().toString()).contains("let it commit, then post");
    }

    @Test
    void postingFromALambdaInATransactionalClassFails() {
        assertThat(evaluate(OnnoRules.POSTING_RUNS_OUTSIDE_SPRING_TRANSACTIONS,
                Fixtures.TransactionalClassPostsInLambda.class).getFailureReport().getDetails())
                .anySatisfy(detail -> assertThat(detail).contains("PostingService.unpost"));
    }

    @Test
    void postingChecksDelegatesWithoutTreatingSelfInvocationAsSuspension() {
        var violations = evaluate(OnnoRules.POSTING_RUNS_OUTSIDE_SPRING_TRANSACTIONS,
                Fixtures.DelegatesPosting.class, Fixtures.PostingHelper.class).getFailureReport().getDetails();

        assertThat(violations).hasSize(3)
                .anySatisfy(detail -> assertThat(detail).contains("saveAndPost", "PostingHelper.post", "PostingService.post"))
                .anySatisfy(detail -> assertThat(detail).contains("selfInvokesSuspension", "PostingService.post"))
                .anySatisfy(detail -> assertThat(detail).contains("postThroughNewObject", "PostingService.post"))
                .noneSatisfy(detail -> assertThat(detail).contains("postAcrossBoundary"));
    }

    @Test
    void postingChecksTheReceiverOfEachSuspensionBoundary() {
        var violations = evaluate(OnnoRules.POSTING_RUNS_OUTSIDE_SPRING_TRANSACTIONS,
                Fixtures.PostingReceivers.class, Fixtures.PostingHelper.class).getFailureReport().getDetails();

        assertThat(violations).hasSize(5)
                .anySatisfy(detail -> assertThat(detail).contains("throughField", "PostingService.post"))
                .anySatisfy(detail -> assertThat(detail).contains("throughFactory", "PostingService.post"))
                .anySatisfy(detail -> assertThat(detail).contains("throughParameter", "PostingService.post"))
                .anySatisfy(detail -> assertThat(detail).contains("throughSupplier", "PostingService.post"))
                .anySatisfy(detail -> assertThat(detail).contains("selfInvokesSuspension", "PostingService.post"));
    }

    @Test
    void postingFollowsVirtualDispatchAndMethodReferences() {
        var violations = evaluate(OnnoRules.POSTING_RUNS_OUTSIDE_SPRING_TRANSACTIONS,
                Fixtures.IndirectPosting.class, Fixtures.PostingPort.class, Fixtures.PostingPortImpl.class,
                Fixtures.BasePosting.class, Fixtures.SubPosting.class).getFailureReport().getDetails();

        assertThat(violations).hasSize(4)
                .anySatisfy(detail -> assertThat(detail).contains("throughInterface", "PostingPortImpl.post"))
                .anySatisfy(detail -> assertThat(detail).contains("throughOverride", "SubPosting.post"))
                .anySatisfy(detail -> assertThat(detail).contains("throughHelperReference", "helperPost"))
                .anySatisfy(detail -> assertThat(detail).contains("throughPostingReference", "PostingService.post"));
    }

    @Test
    void postingFollowsDefaultMethodsInSubinterfaces() {
        var violations = evaluate(OnnoRules.POSTING_RUNS_OUTSIDE_SPRING_TRANSACTIONS,
                Fixtures.DefaultPostingCaller.class, Fixtures.PostingPort.class, Fixtures.DefaultPostingPort.class)
                .getFailureReport().getDetails();

        assertThat(violations).singleElement().satisfies(detail ->
                assertThat(detail).contains("throughDefault", "DefaultPostingPort.post", "PostingService.post"));
    }

    @Test
    void controllersMustNotUseTypedRepositoriesOrPostingService() {
        assertThat(evaluate(OnnoRules.CONTROLLERS_USE_SCOPED_SERVICES, Fixtures.RepositoryController.class)
                .hasViolation()).isTrue();
        assertThat(evaluate(OnnoRules.CONTROLLERS_USE_SCOPED_SERVICES, Fixtures.PostingController.class)
                .hasViolation()).isTrue();
        assertThat(evaluate(OnnoRules.CONTROLLERS_USE_SCOPED_SERVICES, Fixtures.PlainController.class)
                .hasViolation()).isTrue();
        assertThat(evaluate(OnnoRules.CONTROLLERS_USE_SCOPED_SERVICES, Fixtures.PagedController.class,
                Fixtures.SavesThenPosts.class).hasViolation()).isFalse();
    }

    @Test
    void domainClassesStayFrameworkNeutral() {
        assertThat(evaluate(OnnoRules.DOMAIN_MODEL_IS_FRAMEWORK_NEUTRAL, Fixtures.SpringAwareOrder.class)
                .hasViolation()).isTrue();
        assertThat(evaluate(OnnoRules.DOMAIN_MODEL_IS_FRAMEWORK_NEUTRAL, Fixtures.SpringAwareCategory.class)
                .hasViolation()).isTrue();
        assertThat(evaluate(OnnoRules.DOMAIN_MODEL_IS_FRAMEWORK_NEUTRAL, Fixtures.Product.class,
                Fixtures.Category.class, Fixtures.GoodLine.class, Fixtures.SavesThenPosts.class)
                .hasViolation()).isFalse();
    }

    @Test
    void frameworkBaseTypesAreNotClassifiedAsApplicationDomainClasses() {
        JavaClasses imported = classes(CatalogObject.class, HierarchicalCatalogObject.class,
                DocumentObject.class, TabularSectionRow.class, AccumulationRecord.class, InformationRecord.class,
                Fixtures.Product.class, Fixtures.Category.class);
        assertThat(imported.that(OnnoRules.areOnnoDomainClasses()))
                .extracting(com.tngtech.archunit.core.domain.JavaClass::getName)
                .containsExactlyInAnyOrder(Fixtures.Product.class.getName(), Fixtures.Category.class.getName());
    }

    @Test
    void recordsReferenceRecordsByRef() {
        assertThat(evaluate(OnnoRules.RECORDS_REFERENCE_RECORDS_BY_REF, Fixtures.GoodLine.class,
                Fixtures.Product.class).hasViolation()).isFalse();
        assertThat(evaluate(OnnoRules.RECORDS_REFERENCE_RECORDS_BY_REF, Fixtures.EmbeddedProductLine.class)
                .hasViolation()).isTrue();
        assertThat(evaluate(OnnoRules.RECORDS_REFERENCE_RECORDS_BY_REF, Fixtures.EmbeddedProductList.class)
                .getFailureReport().getDetails()).hasSize(2);
    }

    @Test
    void plainListMethodsDrainKeysetWindows() {
        assertThat(evaluate(OnnoRules.FULL_LISTS_DRAIN_KEYSET_WINDOWS, Fixtures.Lists.class)
                .getFailureReport().getDetails()).singleElement().asString().contains("firstWindowOnly");
    }

    @Test
    void plainListMethodsCheckDelegatesAndAcceptDrainedResults() {
        var violations = evaluate(OnnoRules.FULL_LISTS_DRAIN_KEYSET_WINDOWS,
                Fixtures.DelegatingLists.class, Fixtures.Lists.class).getFailureReport().getDetails();

        assertThat(violations).hasSize(2)
                .anySatisfy(detail -> assertThat(detail).contains("firstWindowOnly"))
                .anySatisfy(detail -> assertThat(detail).contains("DelegatingLists.incomplete", "pageRows", "Page.rows"));
    }

    @Test
    void plainListMethodsFollowDispatchAndReferencesWithoutIgnoringRowsAfterPaginationCalls() {
        var violations = evaluate(OnnoRules.FULL_LISTS_DRAIN_KEYSET_WINDOWS, Fixtures.IndirectLists.class,
                Fixtures.ListPort.class, Fixtures.ListPortImpl.class, Fixtures.Lists.class,
                su.onno.service.KeysetWindow.class).getFailureReport().getDetails();

        assertThat(violations).hasSize(7)
                .anySatisfy(detail -> assertThat(detail).contains("firstWindowOnly"))
                .anySatisfy(detail -> assertThat(detail).contains("throughInterface", "ListPortImpl.fetch"))
                .anySatisfy(detail -> assertThat(detail).contains("throughRowsReference", "Page.rows"))
                .anySatisfy(detail -> assertThat(detail).contains("throughInlineLambda", "Page.rows"))
                .anySatisfy(detail -> assertThat(detail).contains("throughEnvelope", "envelope"))
                .anySatisfy(detail -> assertThat(detail).contains("throughMetadata", "checksMetadata"))
                .anySatisfy(detail -> assertThat(detail).contains("throughUnusedDrain", "discardsDrain"));
    }

    @Test
    void plainListMethodsAcceptCollectingTheFirstPageBeforeTheCursorLoop() {
        assertThat(evaluate(OnnoRules.FULL_LISTS_DRAIN_KEYSET_WINDOWS, Fixtures.PrefetchedLists.class)
                .getFailureReport().getDetails()).hasSize(2)
                .anySatisfy(detail -> assertThat(detail).contains("readsOnlyFirstPage"))
                .anySatisfy(detail -> assertThat(detail).contains("rereadsFirstPageWhileAdvancingAnother"));
    }

    @Test
    void getEndpointsReturnKeysetWindows() {
        assertThat(evaluate(OnnoRules.COLLECTION_ENDPOINTS_RETURN_KEYSET_WINDOWS, Fixtures.PagedController.class)
                .hasViolation()).isFalse();
        assertThat(evaluate(OnnoRules.COLLECTION_ENDPOINTS_RETURN_KEYSET_WINDOWS, Fixtures.BareListController.class)
                .getFailureReport().getDetails()).hasSize(2);
    }

    @Test
    void processActorsComeFromAccessSubjectOrSystem() {
        assertThat(evaluate(OnnoRules.PROCESS_ACTORS_COME_FROM_SUBJECT, Fixtures.SubjectProcessStarter.class)
                .hasViolation()).isFalse();
        EvaluationResult legacy = evaluate(OnnoRules.PROCESS_ACTORS_COME_FROM_SUBJECT,
                Fixtures.LegacyProcessStarter.class);
        assertThat(legacy.getFailureReport().getDetails()).singleElement().asString()
                .contains("ProcessActor(String, Set)");
        assertThat(legacy.getFailureReport().toString()).contains("ProcessActor.from(subject)");
    }

    @Test
    void nonControllersDoNotConstructResponseStatusException() {
        assertThat(evaluate(OnnoRules.NO_HTTP_EXCEPTIONS_OUTSIDE_CONTROLLERS,
                Fixtures.HttpThrowingController.class, Fixtures.HttpCatchingAdapter.class)
                .hasViolation()).isFalse();
        EvaluationResult service = evaluate(OnnoRules.NO_HTTP_EXCEPTIONS_OUTSIDE_CONTROLLERS,
                Fixtures.HttpThrowingService.class);
        assertThat(service.getFailureReport().getDetails()).singleElement().asString()
                .contains("ResponseStatusException");
        assertThat(service.getFailureReport().toString()).contains("su.onno.error");
    }

    @Test
    void allPassesOnCompliantClassesAndOnNothing() {
        assertThat(evaluate(OnnoRules.all(), Fixtures.Product.class, Fixtures.GoodLine.class,
                Fixtures.SavesThenPosts.class, Fixtures.PagedController.class,
                Fixtures.SubjectProcessStarter.class, Fixtures.HttpThrowingController.class,
                Fixtures.HttpCatchingAdapter.class).hasViolation()).isFalse();
        assertThat(evaluate(OnnoRules.all(), String.class).hasViolation()).isFalse();
    }
}
