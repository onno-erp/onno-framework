package su.onno.error.http;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import org.junit.jupiter.api.Test;
import su.onno.archunit.OnnoRules;

import java.nio.file.Path;

/**
 * Architecture guardrails for the shared HTTP error starter. Each rule's failure message names the
 * fix; the rules live in {@link su.onno.archunit.OnnoRules}.
 */
class ErrorStarterArchitectureTest {

    /** This module's production classes (Gradle runs tests from the project directory). */
    private static final JavaClasses CLASSES = new ClassFileImporter().importPath(Path.of("build/classes/java/main"));

    @Test
    void sharedOnnoRulesHold() {
        OnnoRules.all().check(CLASSES);
    }
}
