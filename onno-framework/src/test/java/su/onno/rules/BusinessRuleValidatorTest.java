package su.onno.rules;

import org.junit.jupiter.api.Test;
import su.onno.validation.ValidationErrors;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** Business rules are collected from {@link HasBusinessRules}, and still from the deprecated {@link Validated}. */
class BusinessRuleValidatorTest {

    static final class Current implements HasBusinessRules {
        @Override
        public List<BusinessRule> rules() {
            return List.of(BusinessRule.onField("total", "Total must be positive", () -> false),
                    new BusinessRule("dates", "Dates are out of order", () -> false));
        }
    }

    @SuppressWarnings("deprecation") // the former name must keep working until it is removed
    static final class Legacy implements Validated {
        @Override
        public List<BusinessRule> rules() {
            return List.of(new BusinessRule("legacy", "Legacy rule failed", () -> false));
        }
    }

    private final BusinessRuleValidator validator = new BusinessRuleValidator();

    @Test
    void collectsFieldAndFormRules() {
        ValidationErrors errors = new ValidationErrors();
        validator.collect(new Current(), errors);

        assertThat(errors.fieldErrors()).containsEntry("total", List.of("Total must be positive"));
        assertThat(errors.formErrors()).containsExactly("Dates are out of order");
    }

    @Test
    void deprecatedValidatedIsStillChecked() {
        ValidationErrors errors = new ValidationErrors();
        validator.collect(new Legacy(), errors);

        assertThat(errors.formErrors()).containsExactly("Legacy rule failed");
    }
}
