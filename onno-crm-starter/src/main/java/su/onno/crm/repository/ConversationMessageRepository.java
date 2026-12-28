package su.onno.crm.repository;

import org.springframework.data.jdbc.repository.query.Query;
import org.springframework.data.repository.query.Param;
import su.onno.crm.domain.Conversation;
import su.onno.types.Ref;
import su.onno.crm.domain.ConversationMessage;
import su.onno.repository.CatalogRepository;
import su.onno.repository.IncludesDeleted;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ConversationMessageRepository extends CatalogRepository<ConversationMessage> {
    String SELECT = "SELECT * FROM catalog_crm_conversation_messages";
    String ROW_MAPPER = "crmConversationMessageRowMapper";

    @Override
    @IncludesDeleted
    @Query(value = SELECT, rowMapperRef = ROW_MAPPER)
    List<ConversationMessage> findAll();

    @Override
    @IncludesDeleted
    @Query(value = SELECT + " WHERE _id = :id", rowMapperRef = ROW_MAPPER)
    Optional<ConversationMessage> findById(@Param("id") UUID id);

    @Override
    @IncludesDeleted
    @Query(value = SELECT + " WHERE _code = :code", rowMapperRef = ROW_MAPPER)
    Optional<ConversationMessage> findByCode(@Param("code") String code);

    @Override
    @Query(value = SELECT + " WHERE _deletion_mark = false", rowMapperRef = ROW_MAPPER)
    List<ConversationMessage> findByDeletionMarkFalse();

    @Override
    @Query(value = SELECT + " WHERE _code = :code AND _deletion_mark = false", rowMapperRef = ROW_MAPPER)
    Optional<ConversationMessage> findByCodeAndDeletionMarkFalse(@Param("code") String code);

    @Override
    @Query(value = SELECT + " WHERE _id = :id AND _deletion_mark = false", rowMapperRef = ROW_MAPPER)
    Optional<ConversationMessage> findByIdAndDeletionMarkFalse(@Param("id") UUID id);

    @Override
    default List<ConversationMessage> findAllById(Iterable<UUID> ids) {
        var requested = new ArrayList<UUID>();
        ids.forEach(requested::add);
        return requested.isEmpty() ? List.of() : findByIdIn(requested);
    }

    @IncludesDeleted
    @Query(value = SELECT + " WHERE _id IN (:ids)", rowMapperRef = ROW_MAPPER)
    List<ConversationMessage> findByIdIn(@Param("ids") List<UUID> ids);

    @Query(value = SELECT + " WHERE conversation = :conversation AND _deletion_mark = false ORDER BY sent_at ASC",
            rowMapperRef = ROW_MAPPER)
    List<ConversationMessage> findByConversationAndDeletionMarkFalseOrderBySentAtAsc(
            @Param("conversation") Ref<Conversation> conversation);
}
