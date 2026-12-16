package su.onno.crm.repository;

import org.springframework.beans.factory.BeanFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.data.jdbc.core.convert.Identifier;
import org.springframework.data.jdbc.core.convert.JdbcConverter;
import org.springframework.data.mapping.callback.EntityCallbacks;
import org.springframework.data.relational.core.mapping.event.AfterConvertCallback;
import org.springframework.data.relational.core.mapping.event.AfterConvertEvent;
import org.springframework.data.relational.domain.RowDocument;
import org.springframework.data.util.TypeInformation;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.support.JdbcUtils;
import su.onno.crm.domain.Conversation;
import su.onno.crm.domain.ConversationMessage;

import java.time.LocalDateTime;

@Configuration(proxyBeanMethods = false)
public class CrmRepositoryConfiguration {

    private final EntityCallbacks callbacks;
    private final ApplicationEventPublisher events;

    CrmRepositoryConfiguration(BeanFactory beanFactory, ApplicationEventPublisher events) {
        this.callbacks = EntityCallbacks.create(beanFactory);
        this.events = events;
    }

    @Bean
    @Lazy
    RowMapper<Conversation> crmConversationRowMapper(JdbcConverter converter) {
        return temporalMapper(converter, Conversation.class, "last_message_at");
    }

    @Bean
    @Lazy
    RowMapper<ConversationMessage> crmConversationMessageRowMapper(JdbcConverter converter) {
        return temporalMapper(converter, ConversationMessage.class, "sent_at");
    }

    // These plain TIMESTAMP columns contain UTC fields. Reading them as a legacy JDBC Timestamp
    // can normalize a daylight-saving gap in the JVM zone before Spring converts the entity.
    private <T> RowMapper<T> temporalMapper(JdbcConverter converter, Class<T> aggregate,
            String timestampColumn) {
        TypeInformation<T> type = TypeInformation.of(aggregate);
        return (rs, rowNumber) -> {
            var metadata = rs.getMetaData();
            var row = new RowDocument(metadata.getColumnCount());
            for (int i = 1; i <= metadata.getColumnCount(); i++) {
                String column = JdbcUtils.lookupColumnName(metadata, i);
                Object value = column.equalsIgnoreCase(timestampColumn)
                        ? rs.getObject(i, LocalDateTime.class) : JdbcUtils.getResultSetValue(rs, i);
                row.putIfAbsent(column, value);
            }
            T result = converter.readAndResolve(type, row, Identifier.empty());
            // A rowMapperRef replaces the default mapper, including its after-convert processing.
            events.publishEvent(new AfterConvertEvent<>(result));
            return callbacks.callback(AfterConvertCallback.class, result);
        };
    }
}
