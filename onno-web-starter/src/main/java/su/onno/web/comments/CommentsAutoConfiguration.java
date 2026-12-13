package su.onno.web.comments;

import su.onno.types.InfrastructureTime;
import java.time.Clock;

import su.onno.metadata.MetadataRegistry;
import su.onno.service.CatalogQueryService;
import su.onno.service.CurrentUserResolver;
import su.onno.service.DocumentQueryService;
import su.onno.validation.CheckRegistry;
import su.onno.service.AccessService;
import su.onno.web.UiAutoConfiguration;
import su.onno.web.DefaultListViews;

import org.jdbi.v3.core.Jdbi;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Wires the {@code /api/comments} discussion-thread endpoint, its {@link CommentService} store, and
 * the {@code onno.comments.*} configuration. Gated on a servlet web app and {@code onno.comments
 * .enabled} (default true), and runs after {@link UiAutoConfiguration} so the {@link AccessService}
 * and {@link CurrentUserResolver} it builds on are already present. Comments are a UI-surface
 * feature whose beans hard-depend on the UI beans, so it also requires {@link CheckRegistry} —
 * one of the beans {@code UiAutoConfiguration} only creates when {@code onno.web.enabled} is true.
 * That keeps the context from failing to start when the UI is disabled but comments are left at
 * their default-on flag. Storage is the framework-owned {@code onno_comments} table the service
 * creates on startup — there is no app metadata to model.
 */
@AutoConfiguration(after = UiAutoConfiguration.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
@ConditionalOnBean({MetadataRegistry.class, CheckRegistry.class})
@EnableConfigurationProperties(CommentProperties.class)
@ConditionalOnProperty(prefix = "onno.comments", name = "enabled", havingValue = "true", matchIfMissing = true)
public class CommentsAutoConfiguration {

    @Bean
    public CommentService commentService(Jdbi jdbi, ApplicationEventPublisher events,
                                         CommentProperties properties, MentionResolver mentionResolver,
                                         ObjectProvider<PlatformTransactionManager> transactions,
                                         ObjectProvider<Clock> clocks) {
        return new CommentService(jdbi, event -> {
            if (!TransactionSynchronizationManager.isActualTransactionActive()
                    || !TransactionSynchronizationManager.isSynchronizationActive()) {
                events.publishEvent(event);
                return;
            }
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    // Synchronous notification listeners may write to the database.
                    // Suspend the completed transaction so those writes use a fresh connection.
                    TransactionTemplate outsideTransaction = new TransactionTemplate(transactions.getObject());
                    outsideTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_NOT_SUPPORTED);
                    outsideTransaction.executeWithoutResult(status -> events.publishEvent(event));
                }
            });
        }, properties, mentionResolver, clocks.getIfAvailable(() -> InfrastructureTime.SYSTEM_CLOCK));
    }

    @Bean
    public MentionResolver mentionResolver(MetadataRegistry registry, AccessService access, Jdbi jdbi,
                                           su.onno.service.RecordScopeCompiler recordScopeCompiler) {
        return new MentionResolver(registry, access, jdbi, recordScopeCompiler);
    }

    @Bean
    public MentionController mentionController(MetadataRegistry registry, CatalogQueryService catalogQuery,
                                              DocumentQueryService documentQuery, AccessService access,
                                              CommentProperties properties, su.onno.service.IdentityBinding identityBinding,
                                              MentionResolver mentionResolver) {
        return new MentionController(registry, catalogQuery, documentQuery, access, properties, identityBinding,
                mentionResolver);
    }

    @Bean
    public CommentController commentController(CommentService commentService, AccessService access,
                                               CurrentUserResolver currentUserResolver,
                                               CommentAuthorAvatars authorAvatars,
                                               CommentProperties properties, DefaultListViews viewResolver,
                                               CatalogQueryService catalogQuery,
                                               DocumentQueryService documentQuery,
                                               MentionResolver mentionResolver) {
        return new CommentController(commentService, access, currentUserResolver, authorAvatars,
                properties, viewResolver, catalogQuery, documentQuery, mentionResolver);
    }
}
