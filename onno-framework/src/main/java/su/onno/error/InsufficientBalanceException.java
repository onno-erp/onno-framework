package su.onno.error;

import java.math.BigDecimal;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** A balance would become negative. Carries the affected key and positive resource shortfall. */
public class InsufficientBalanceException extends ConflictException {
    private final String register;
    private final Map<String, Object> dimensions;
    private final String resource;
    private final BigDecimal shortfall;

    public InsufficientBalanceException(String message, String register, Map<String, Object> dimensions,
                                        String resource, BigDecimal shortfall) {
        super(message);
        this.register = register;
        this.dimensions = Collections.unmodifiableMap(new LinkedHashMap<>(dimensions));
        this.resource = resource;
        this.shortfall = shortfall;
    }

    @Override public String code() { return "insufficient_balance"; }
    public String register() { return register; }
    public Map<String, Object> dimensions() { return dimensions; }
    public String resource() { return resource; }
    public BigDecimal shortfall() { return shortfall; }
}
