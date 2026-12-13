package su.onno.crm.repository;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration;
import org.springframework.boot.autoconfigure.jdbc.DataSourceTransactionManagerAutoConfiguration;
import org.springframework.boot.autoconfigure.jdbc.JdbcTemplateAutoConfiguration;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.jdbc.repository.config.EnableJdbcRepositories;
import su.onno.crm.domain.Channel;
import su.onno.crm.domain.Conversation;
import su.onno.crm.domain.ConversationMessage;
import su.onno.crm.domain.DeliveryStatus;
import su.onno.crm.domain.Inbox;
import su.onno.crm.domain.MessageDirection;
import su.onno.crm.domain.MessageKind;
import su.onno.spring.OnnoAutoConfiguration;
import su.onno.spring.OnnoSimpleJdbcRepository;
import su.onno.types.Ref;

import java.time.LocalDateTime;
import java.util.List;
import java.util.TimeZone;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class CrmRepositoryTimeTest {

    @Configuration(proxyBeanMethods = false)
    @EnableJdbcRepositories(basePackageClasses = ConversationRepository.class,
            repositoryBaseClass = OnnoSimpleJdbcRepository.class)
    static class Repositories {}

    @Test
    void preservesUtcFieldsInsideTheJvmDaylightSavingGapDuringReadsAndUpdates() {
        var before = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"));
            new ApplicationContextRunner()
                    .withConfiguration(AutoConfigurations.of(DataSourceAutoConfiguration.class,
                            JdbcTemplateAutoConfiguration.class, DataSourceTransactionManagerAutoConfiguration.class,
                            OnnoAutoConfiguration.class))
                    .withUserConfiguration(Repositories.class, CrmRepositoryConfiguration.class)
                    .withPropertyValues("onno.scan-packages=su.onno.crm.domain", "onno.repository.deletion-check=strict")
                    .run(context -> {
                        assertThat(context).hasNotFailed();
                        var conversations = context.getBean(ConversationRepository.class);
                        var messages = context.getBean(ConversationMessageRepository.class);
                        LocalDateTime expected = LocalDateTime.parse("2026-03-08T02:30:00.123456");
                        UUID customer = UUID.randomUUID();

                        var inbox = new Inbox();
                        inbox.setChannel(Channel.EMAIL);
                        inbox.setAddress("inbox@example.test");
                        UUID inboxId = context.getBean(InboxRepository.class).save(inbox).getId();

                        var newConversation = new Conversation();
                        newConversation.setCustomer(customer);
                        newConversation.setInbox(Ref.of(Inbox.class, inboxId));
                        newConversation.setChannel(Channel.EMAIL);
                        newConversation.setSubject("Subject");
                        newConversation.setLastMessageAt(expected);
                        UUID conversationId = conversations.save(newConversation).getId();

                        var newMessage = new ConversationMessage();
                        newMessage.setConversation(Ref.of(Conversation.class, conversationId));
                        newMessage.setKind(MessageKind.CUSTOMER_MESSAGE);
                        newMessage.setDirection(MessageDirection.INBOUND);
                        newMessage.setChannel(Channel.EMAIL);
                        newMessage.setAuthorName("Author");
                        newMessage.setBody("Body");
                        newMessage.setSentAt(expected);
                        newMessage.setDeliveryStatus(DeliveryStatus.RECEIVED);
                        UUID messageId = messages.save(newMessage).getId();

                        var conversation = conversations.findById(conversationId).orElseThrow();
                        assertThat(conversation.getInbox()).isEqualTo(Ref.of(Inbox.class, inboxId));
                        assertThat(conversation.getLastMessageAt()).isEqualTo(expected);
                        assertThat(conversations.findAllById(List.of(conversationId))).singleElement()
                                .satisfies(row -> assertThat(row.getLastMessageAt()).isEqualTo(expected));
                        assertThat(conversations.findAllById(List.of())).isEmpty();
                        assertThat(conversations.findByCustomerAndDeletionMarkFalse(customer)).singleElement()
                                .satisfies(row -> assertThat(row.getLastMessageAt()).isEqualTo(expected));
                        assertThat(messages.findByConversationAndDeletionMarkFalseOrderBySentAtAsc(
                                Ref.of(Conversation.class, conversationId))).singleElement()
                                .satisfies(row -> assertThat(row.getSentAt()).isEqualTo(expected));

                        var message = messages.findActiveById(messageId).orElseThrow();
                        assertThat(message.isNew()).isFalse();
                        assertThat(message.getSentAt()).isEqualTo(expected);
                        message.setBody("Edited");
                        messages.save(message);
                        assertThat(messages.findActiveById(messageId).orElseThrow().getSentAt()).isEqualTo(expected);
                        messages.delete(message);
                        assertThat(messages.findActiveById(messageId)).isEmpty();
                        assertThat(messages.findById(messageId).orElseThrow().getSentAt()).isEqualTo(expected);
                    });
        } finally {
            TimeZone.setDefault(before);
        }
    }
}
