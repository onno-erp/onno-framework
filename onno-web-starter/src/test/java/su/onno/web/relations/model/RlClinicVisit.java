package su.onno.web.relations.model;

import su.onno.annotations.Attribute;
import su.onno.annotations.Document;
import su.onno.model.DocumentObject;
import su.onno.types.Ref;

@Document(name = "RlClinicVisits")
public class RlClinicVisit extends DocumentObject {
    @Attribute(readOnly = true)
    private Ref<RlClinic> clinic;
}
