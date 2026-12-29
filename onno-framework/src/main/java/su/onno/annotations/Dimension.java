package su.onno.annotations;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks a grouping/filtering key on an accumulation or information register.
 *
 * <p>An {@link Enumeration}-typed dimension is stored as the enumeration constant's deterministic
 * UUID, just like an enum {@link Attribute}; accumulation-register posting, totals, filters, and
 * typed reads perform that conversion automatically.</p>
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.FIELD)
public @interface Dimension {

    String name() default "";

    String displayName() default "";

    /**
     * Makes this dimension (part of) the sequence key of a {@code CHRONOLOGICAL} accumulation
     * register, so that a backdated change replays only the later documents it can affect instead of
     * every later document of the register. For a moving-average cost register the key is usually the
     * product.
     *
     * <p>It is a promise about every document that moves the register: its movements depend on
     * register balances only in the sequences (values of the key) it writes movements to. A document
     * may span several sequences; a change then follows it into all of them. Reads must go through
     * the register repositories, be filtered by the key, and concern only registers that keep the
     * same promise. Posting checks this on every run and fails with a {@code FrameworkException}
     * when {@code handlePosting} breaks it; reads by hand-written SQL are not seen by the check.</p>
     */
    boolean sequenceKey() default false;
}
