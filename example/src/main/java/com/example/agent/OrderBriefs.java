package com.example.agent;

import com.example.access.AppRole;
import com.example.domain.documents.Order;
import com.example.domain.enumerations.OrderStatus;
import com.example.repositories.OrderRepository;
import org.jobrunr.scheduling.JobScheduler;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import su.onno.agent.spi.AgentRuntime;
import su.onno.events.EntityChangedEvent;
import su.onno.service.AccessSubjectResolver;
import su.onno.web.notifications.NotificationRequest;
import su.onno.web.notifications.NotificationService;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Optional example. Only new orders after startup can spend the server's model budget. */
@Component
@Profile("order-briefs")
public class OrderBriefs {
    private static final Logger log = LoggerFactory.getLogger(OrderBriefs.class);

    private final AgentRuntime runtime;
    private final AccessSubjectResolver subjects;
    private final OrderRepository orders;
    private final JobScheduler jobs;
    private final NotificationService notifications;
    private volatile boolean ready;

    public OrderBriefs(AgentRuntime runtime, AccessSubjectResolver subjects, OrderRepository orders,
                       JobScheduler jobs, NotificationService notifications) {
        this.runtime = runtime;
        this.subjects = subjects;
        this.orders = orders;
        this.jobs = jobs;
        this.notifications = notifications;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void ready() {
        ready = true;
    }

    @EventListener
    public void created(EntityChangedEvent event) {
        if (!ready || !EntityChangedEvent.CREATED.equals(event.changeType())
                || !EntityChangedEvent.DOCUMENT.equals(event.entityType()) || !"Orders".equals(event.entityName())
                || event.id() == null) return;
        UUID id = event.id();
        try {
            var job = UUID.nameUUIDFromBytes(("books.order-brief:" + id).getBytes(StandardCharsets.UTF_8));
            jobs.enqueue(job, (OrderBriefs worker) -> worker.prepare(id));
        } catch (RuntimeException failure) {
            // The order already committed. A queue outage must not make it look like the save failed.
            log.warn("Could not schedule a brief for order {}", id, failure);
        }
    }

    /** JobRunr persists only the order id. The model never chooses the recipient or writes to the order. */
    public void prepare(UUID id) {
        var order = orders.findById(id).filter(OrderBriefs::eligible).orElse(null);
        if (order == null) return;
        var worker = subjects.build("order-briefs", Set.of(AppRole.ORDER_BRIEFS.name()))
                .withAttributes(Map.of(OrderFacts.TARGET, id));
        var result = runtime.run(new AgentRuntime.Request("books.order-brief", worker,
                "Call book_order_facts. Write a one-sentence packing brief for the bookseller with copies, lines and total. "
                        + "Do not invent stock or delivery information.",
                "Prepare the assigned order.", Set.of(OrderFacts.TOOL)));
        if (!result.calls().contains(OrderFacts.TOOL)) return;
        // A long lookup may outlive an edit, reassignment, cancellation or posting.
        orders.findById(id).filter(OrderBriefs::eligible)
                .filter(current -> current.getVersion().equals(order.getVersion()))
                .ifPresent(current -> notifications.notify(NotificationRequest.to(current.getAssignedTo().id().toString())
                        .title("AI brief for order " + current.getNumber()).body(result.text())
                        .link("documents/orders/" + id).build()));
    }

    private static boolean eligible(Order order) {
        return !order.isDeletionMark() && !order.isPosted() && order.getStatus() == OrderStatus.NEW
                && order.getAssignedTo() != null;
    }
}
