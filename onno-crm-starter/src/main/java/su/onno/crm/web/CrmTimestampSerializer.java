package su.onno.crm.web;

import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.JsonSerializer;
import com.fasterxml.jackson.databind.SerializerProvider;
import su.onno.types.InfrastructureTime;

import java.io.IOException;
import java.time.LocalDateTime;

/** Exposes the UTC calendar fields retained by the CRM domain API as an ISO instant. */
public final class CrmTimestampSerializer extends JsonSerializer<LocalDateTime> {
    @Override
    public void serialize(LocalDateTime value, JsonGenerator generator, SerializerProvider serializers) throws IOException {
        generator.writeString(InfrastructureTime.fromStorage(value).toString());
    }
}
