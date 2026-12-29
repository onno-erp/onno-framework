package com.example.agent;

import com.example.BookstoreApp;
import com.example.domain.catalogs.Book;
import com.example.domain.catalogs.Customer;
import com.example.domain.catalogs.Employee;
import com.example.domain.documents.Order;
import com.example.domain.documents.OrderLine;
import com.example.repositories.BookRepository;
import com.example.repositories.CustomerRepository;
import com.example.repositories.EmployeeRepository;
import com.example.repositories.OrderRepository;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import su.onno.types.Ref;
import su.onno.web.notifications.NotificationStore;

import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.file.Path;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;

/** The real order event, JobRunr worker, scoped lookup and notification, with a local model fixture. */
class OrderBriefsTest {
    @Test
    void briefsOnlyTheAssignedOrderAndDropsStaleReplies(@TempDir Path temp) throws Exception {
        var requests = new LinkedBlockingQueue<String>();
        var beforeReply = new AtomicReference<Runnable>(() -> {});
        var model = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        model.createContext("/v1/chat/completions", exchange -> {
            try (exchange) {
                String body = new String(exchange.getRequestBody().readAllBytes(), UTF_8);
                requests.add(body);
                boolean answering = body.contains("tool_call_id");
                if (answering) beforeReply.get().run();
                byte[] reply = (answering ? """
                        data: {"choices":[{"delta":{"content":"Pack four copies."},"finish_reason":"stop"}]}

                        """ : """
                        data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"book_order_facts","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}

                        """).getBytes(UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, reply.length);
                exchange.getResponseBody().write(reply);
            }
        });
        model.start();
        try (var app = new SpringApplicationBuilder(BookstoreApp.class).profiles("order-briefs").run(
                "--spring.datasource.url=jdbc:h2:mem:orderbrief",
                "--server.address=127.0.0.1", "--server.port=0", "--logging.level.root=WARN",
                "--onno.media.filesystem.directory=" + temp, "--onno.agent.enabled=false",
                "--onno.agent.base-url=http://127.0.0.1:" + model.getAddress().getPort() + "/v1",
                "--onno.agent.api-key=fixture", "--onno.agent.model=fixture")) {
            var orders = app.getBean(OrderRepository.class);
            var notifications = app.getBean(NotificationStore.class);
            var employee = app.getBean(EmployeeRepository.class).findAllActive().getFirst().getId();
            var order = new Order();
            order.setAssignedTo(Ref.of(Employee.class, employee));
            order.setCustomer(Ref.of(Customer.class, app.getBean(CustomerRepository.class).findAllActive().getFirst().getId()));
            order.setNote("private note");
            var line = new OrderLine();
            line.setBook(Ref.of(Book.class, app.getBean(BookRepository.class).findAllActive().getFirst().getId()));
            line.setUnitPrice(BigDecimal.TEN);
            line.setQuantity(BigDecimal.valueOf(4));
            order.getItems().add(line);
            var saved = orders.save(order);

            var request = requests.poll(25, TimeUnit.SECONDS);
            assertNotNull(request, "Expected an order job after commit");
            assertTrue(request.contains("book_order_facts"));
            assertFalse(request.contains("find_records"));
            var answer = requests.poll(5, TimeUnit.SECONDS);
            assertNotNull(answer);
            assertTrue(answer.contains("Copies: 4") && answer.contains("lines: 1, USD: 40"), answer);
            assertFalse(answer.contains("private note") || answer.contains(saved.getCustomer().id().toString()));

            String title = "AI brief for order " + saved.getNumber();
            var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (notifications.list(employee.toString(), false, null, 50).items().stream().noneMatch(n -> n.title().equals(title))
                    && System.nanoTime() < deadline) Thread.sleep(50);
            var brief = notifications.list(employee.toString(), false, null, 50).items().stream()
                    .filter(n -> n.title().equals(title)).findFirst().orElseThrow();
            assertEquals("Pack four copies.", brief.body());
            assertEquals("documents/orders/" + saved.getId(), brief.link());

            beforeReply.set(() -> {
                var edit = orders.findById(saved.getId()).orElseThrow();
                edit.setNote("changed");
                orders.save(edit);
            });
            app.getBean(OrderBriefs.class).prepare(saved.getId());
            assertEquals("changed", orders.findById(saved.getId()).orElseThrow().getNote());
            assertEquals(1, notifications.list(employee.toString(), false, null, 50).items().stream()
                    .filter(n -> n.title().equals(title)).count());
        } finally {
            model.stop(0);
        }
    }
}
