package su.onno.web.undo;

import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.event.EventListener;
import su.onno.access.FieldWritePolicy;
import su.onno.access.RecordAccessPolicy;
import su.onno.access.RecordScope;
import su.onno.access.RoleGrants;
import su.onno.access.RoleKey;
import su.onno.events.EntityChangedEvent;
import su.onno.service.EntityAccessPolicy;
import su.onno.web.undo.model.UdCustomer;
import su.onno.web.undo.model.UdOrder;

@SpringBootConfiguration
@EnableAutoConfiguration
public class UndoTestApp {

    /** What a test runs once a change is committed, before its caller goes on. */
    static volatile Runnable changed;

    enum UdRole implements RoleKey { STAFF, READER, CLERK, BLIND, LOCAL }

    @Bean
    RoleGrants undoRoles() {
        return RoleGrants.of(UdRole.class)
                .role(UdRole.STAFF, r -> r.write(UdCustomer.class).post(UdOrder.class).unpost(UdOrder.class))
                .role(UdRole.READER, r -> r.read(UdOrder.class))
                .role(UdRole.CLERK, r -> r.write(UdOrder.class))
                .role(UdRole.BLIND, r -> r.post(UdOrder.class).unpost(UdOrder.class))
                .role(UdRole.LOCAL, r -> r.post(UdOrder.class).unpost(UdOrder.class));
    }

    @Bean
    RecordAccessPolicy hiddenCustomers() {
        return RecordAccessPolicy.forCatalog(UdCustomer.class).appliesTo("STAFF")
                .read(RecordScope.not(RecordScope.eq("description", "hidden")))
                .write(RecordScope.all());
    }

    @Bean
    FieldWritePolicy<UdOrder> staffFields() {
        return FieldWritePolicy.of(UdOrder.class, fields -> {
            fields.field("terms").editableBy(UdRole.STAFF);
            fields.field("lines.price").editableBy(UdRole.STAFF);
        });
    }

    /** BLIND may write what it may not read. */
    @Bean
    EntityAccessPolicy writeOnly() {
        return (roles, type, name, write) -> write || !roles.contains("BLIND") || !"udorders".equals(name);
    }

    /** LOCAL sees the orders of one city. */
    @Bean
    RecordAccessPolicy localOrders() {
        return RecordAccessPolicy.forDocument(UdOrder.class).appliesTo("LOCAL").read(RecordScope.eq("city", "Oslo"))
                .write(RecordScope.all());
    }

    @EventListener
    void changed(EntityChangedEvent event) {
        Runnable hook = changed;
        changed = null;
        if (hook != null) hook.run();
    }
}
