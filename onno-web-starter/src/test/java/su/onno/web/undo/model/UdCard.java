package su.onno.web.undo.model;

import su.onno.annotations.Attribute;
import su.onno.model.TabularSectionRow;

public class UdCard extends TabularSectionRow {

    @Attribute
    private String label;

    @Attribute(secret = true, length = 200)
    private String pin;
}
