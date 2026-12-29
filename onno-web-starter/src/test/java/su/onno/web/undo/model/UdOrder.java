package su.onno.web.undo.model;

import su.onno.annotations.Attribute;
import su.onno.annotations.Document;
import su.onno.annotations.TabularSection;
import su.onno.lifecycle.AfterWriteHandler;
import su.onno.lifecycle.BeforeDeleteHandler;
import su.onno.lifecycle.BeforeUnpostHandler;
import su.onno.lifecycle.BeforeWriteHandler;
import su.onno.lifecycle.Postable;
import su.onno.model.DocumentObject;
import su.onno.posting.PostingContext;
import su.onno.types.Ref;

import java.util.ArrayList;
import java.util.List;

/** Everything undo has to be careful about: protected, secret and withheld values, and hooks. */
@Document(name = "UdOrders")
public class UdOrder extends DocumentObject
        implements BeforeWriteHandler, AfterWriteHandler, BeforeDeleteHandler, BeforeUnpostHandler, Postable {

    /** What a test runs in the middle of an operation, once. */
    public static volatile Runnable afterWrite;
    public static volatile Runnable beforeDelete;
    public static volatile Runnable beforeUnpost;

    @Attribute
    private String note;

    @Attribute
    private String city;

    @Attribute(readOnly = true)
    private String approval;

    @Attribute(secret = true, length = 200)
    private String token;

    @Attribute
    private Ref<UdCustomer> customer;

    @TabularSection(name = "lines")
    private List<UdLine> lines = new ArrayList<>();

    @TabularSection(name = "cards")
    private List<UdCard> cards = new ArrayList<>();

    @Override
    public void beforeWrite() {
        for (UdLine line : lines) {
            if (line.cost == null && line.quantity != null) line.cost = line.quantity * 2;
        }
    }

    @Override
    public void afterWrite() {
        Runnable hook = afterWrite;
        afterWrite = null;
        if (hook != null) hook.run();
    }

    @Override
    public void beforeDelete() {
        Runnable hook = beforeDelete;
        beforeDelete = null;
        if (hook != null) hook.run();
    }

    @Override
    public void beforeUnpost() {
        Runnable hook = beforeUnpost;
        beforeUnpost = null;
        if (hook != null) hook.run();
    }

    @Override
    public void handlePosting(PostingContext context) {
    }
}
