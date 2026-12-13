package su.onno.crm.repository;

import org.springframework.data.jdbc.repository.query.Query;
import org.springframework.data.repository.query.Param;
import su.onno.crm.domain.Conversation;
import su.onno.repository.CatalogRepository;
import su.onno.repository.IncludesDeleted;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ConversationRepository extends CatalogRepository<Conversation> {
    String SELECT = "SELECT * FROM catalog_crm_conversations";
    String ROW_MAPPER = "crmConversationRowMapper";

    @Override
    @IncludesDeleted
    @Query(value = SELECT, rowMapperRef = ROW_MAPPER)
    List<Conversation> findAll();

    @Override
    @IncludesDeleted
    @Query(value = SELECT + " WHERE _id = :id", rowMapperRef = ROW_MAPPER)
    Optional<Conversation> findById(@Param("id") UUID id);

    @Override
    @IncludesDeleted
    @Query(value = SELECT + " WHERE _code = :code", rowMapperRef = ROW_MAPPER)
    Optional<Conversation> findByCode(@Param("code") String code);

    @Override
    @Query(value = SELECT + " WHERE _deletion_mark = false", rowMapperRef = ROW_MAPPER)
    List<Conversation> findByDeletionMarkFalse();

    @Override
    @Query(value = SELECT + " WHERE _code = :code AND _deletion_mark = false", rowMapperRef = ROW_MAPPER)
    Optional<Conversation> findByCodeAndDeletionMarkFalse(@Param("code") String code);

    @Override
    @Query(value = SELECT + " WHERE _id = :id AND _deletion_mark = false", rowMapperRef = ROW_MAPPER)
    Optional<Conversation> findByIdAndDeletionMarkFalse(@Param("id") UUID id);

    @Override
    default List<Conversation> findAllById(Iterable<UUID> ids) {
        var requested = new ArrayList<UUID>();
        ids.forEach(requested::add);
        return requested.isEmpty() ? List.of() : findByIdIn(requested);
    }

    @IncludesDeleted
    @Query(value = SELECT + " WHERE _id IN (:ids)", rowMapperRef = ROW_MAPPER)
    List<Conversation> findByIdIn(@Param("ids") List<UUID> ids);

    @Query(value = SELECT + " WHERE customer = :customer AND _deletion_mark = false", rowMapperRef = ROW_MAPPER)
    List<Conversation> findByCustomerAndDeletionMarkFalse(@Param("customer") UUID customer);
}
