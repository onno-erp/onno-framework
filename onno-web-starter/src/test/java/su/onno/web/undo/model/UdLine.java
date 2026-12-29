package su.onno.web.undo.model;

import su.onno.annotations.Attribute;
import su.onno.model.TabularSectionRow;
import su.onno.types.Ref;

public class UdLine extends TabularSectionRow {

    @Attribute
    Integer quantity;

    /** Given by the order's hook, or by trusted code. */
    @Attribute(readOnly = true)
    Integer cost;

    @Attribute
    Ref<UdCustomer> customer;

    /** For the staff to set. */
    @Attribute
    Integer price;
}
