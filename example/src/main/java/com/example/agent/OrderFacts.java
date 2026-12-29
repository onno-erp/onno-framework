package com.example.agent;

import com.example.domain.documents.Order;
import org.springframework.stereotype.Component;
import su.onno.agent.spi.AgentTool;
import su.onno.agent.spi.AgentToolContributor;
import su.onno.service.AccessService;
import su.onno.service.DocumentQueryService;
import su.onno.service.EntityJsonRepresentation;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** A small scoped lookup shared by the chat and the order brief worker. No customer data or notes. */
@Component
public class OrderFacts implements AgentToolContributor {
    static final String TOOL = "book_order_facts";
    static final String TARGET = "books.orderId";

    private final DocumentQueryService documents;
    private final AccessService access;

    public OrderFacts(DocumentQueryService documents, AccessService access) {
        this.documents = documents;
        this.access = access;
    }

    @Override
    public List<AgentTool> tools(Context context) {
        var subject = context.subject();
        var orders = documents.forClass(Order.class);
        if (!access.canRead(subject, orders)) return List.of();
        // The worker chooses its one order. No model argument can switch it to another customer.
        var target = context.background() ? (UUID) subject.attribute(TARGET) : null;
        if (context.background() && target == null) return List.of();
        Map<String, Object> parameters = target != null
                ? Map.of("type", "object", "properties", Map.of(), "additionalProperties", false)
                : Map.of("type", "object", "required", List.of("orderId"), "additionalProperties", false,
                        "properties", Map.of("orderId", Map.of("type", "string", "description", "Order UUID")));
        return List.of(new AgentTool(TOOL, "Total copies, lines and USD amount for one book order.", parameters, args -> {
            if (target != null && !args.isEmpty()) throw new IllegalArgumentException("This lookup takes no arguments");
            UUID id = target == null ? UUID.fromString(String.valueOf(args.get("orderId"))) : target;
            var order = EntityJsonRepresentation.document(orders, documents.get(subject, orders, id),
                    EntityJsonRepresentation.Mode.LOGICAL);
            if (Boolean.TRUE.equals(order.get("deletionMark"))) throw new IllegalArgumentException("Order unavailable");
            var items = (List<?>) order.get("items");
            var copies = items.stream().map(line -> ((Map<?, ?>) line).get("quantity"))
                    .filter(BigDecimal.class::isInstance).map(BigDecimal.class::cast).reduce(BigDecimal.ZERO, BigDecimal::add);
            return AgentTool.Result.of("Copies: " + copies + ", lines: " + items.size() + ", USD: " + order.get("total"));
        }));
    }
}
