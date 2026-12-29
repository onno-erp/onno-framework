package su.onno.metadata;

import su.onno.model.AccumulationType;
import su.onno.model.PostingOrder;

import java.util.List;

/**
 * @param sequenceKey the dimensions declared {@code @Dimension(sequenceKey = true)}; empty when a
 *                    backdated change replays every later document of the register
 */
public record AccumulationRegisterDescriptor(
        String logicalName,
        String displayTitle,
        String tableName,
        String totalsTableName,
        Class<?> javaClass,
        AccumulationType accumulationType,
        boolean allowNegative,
        PostingOrder postingOrder,
        String context,
        List<AttributeDescriptor> dimensions,
        List<AttributeDescriptor> resources,
        List<AttributeDescriptor> sequenceKey
) {

    /** A register without a sequence key. */
    public AccumulationRegisterDescriptor(
            String logicalName, String displayTitle, String tableName, String totalsTableName,
            Class<?> javaClass, AccumulationType accumulationType, boolean allowNegative,
            PostingOrder postingOrder, String context,
            List<AttributeDescriptor> dimensions, List<AttributeDescriptor> resources) {
        this(logicalName, displayTitle, tableName, totalsTableName, javaClass, accumulationType,
                allowNegative, postingOrder, context, dimensions, resources, List.of());
    }
}
