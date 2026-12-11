package su.onno.archunit;

import com.tngtech.archunit.core.domain.AccessTarget.CodeUnitAccessTarget;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaCodeUnitAccess;
import com.tngtech.archunit.core.domain.JavaMethod;
import com.tngtech.archunit.core.domain.JavaModifier;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiPredicate;
import java.util.function.Predicate;
import java.util.stream.Stream;

/** Call and method-reference edges between the available method bodies. */
final class MethodCalls {
    final MethodBytecode bytecode = new MethodBytecode();
    private final Map<JavaCodeUnitAccess<?>, Set<JavaMethod>> targets = new HashMap<>();

    Set<JavaCodeUnitAccess<?>> reachable(JavaMethod entry, Predicate<JavaCodeUnitAccess<?>> visits,
            Predicate<JavaCodeUnitAccess<?>> matches,
            BiPredicate<JavaCodeUnitAccess<?>, JavaMethod> canFollow) {
        var violations = new LinkedHashSet<JavaCodeUnitAccess<?>>();
        var visited = new HashSet<JavaMethod>();
        var pending = new ArrayDeque<JavaMethod>();
        visited.add(entry);
        pending.add(entry);
        while (!pending.isEmpty()) {
            JavaMethod method = pending.removeFirst();
            Stream<JavaCodeUnitAccess<?>> edges = Stream.concat(method.getMethodCallsFromSelf().stream(),
                    method.getMethodReferencesFromSelf().stream());
            edges.filter(visits).forEach(edge -> {
                if (matches.test(edge)) {
                    violations.add(edge);
                } else {
                    for (JavaMethod target : targets.computeIfAbsent(edge, this::resolve)) {
                        if (!visited.contains(target) && canFollow.test(edge, target)) {
                            visited.add(target);
                            pending.addLast(target);
                        }
                    }
                }
            });
        }
        return violations;
    }

    private Set<JavaMethod> resolve(JavaCodeUnitAccess<?> edge) {
        var result = new LinkedHashSet<JavaMethod>();
        CodeUnitAccessTarget target = edge.getTarget();
        JavaMethod declared = target.resolveMember().filter(JavaMethod.class::isInstance)
                .map(JavaMethod.class::cast).orElse(null);
        if (declared != null && isBody(declared)) result.add(declared);
        if ((declared != null && !isOverridable(declared)) || target.getOwner().getSubclasses().isEmpty()
                || !bytecode.canDispatch(edge)) {
            return result;
        }
        var parameters = target.getRawParameterTypes();
        for (JavaClass receiver : target.getOwner().getAllSubclasses()) {
            if (!receiver.isFullyImported()) continue;
            // Use the effective declaration so a public inherited method can implement an interface.
            List<JavaClass> hierarchy = receiver.isInterface() ? List.of(receiver) : receiver.getClassHierarchy();
            for (JavaClass owner : hierarchy) {
                List<JavaMethod> declaredHere = owner.getMethods().stream()
                        .filter(method -> method.getName().equals(target.getName())
                                && method.getRawParameterTypes().equals(parameters)
                                && method.getRawReturnType().equals(target.getRawReturnType())
                                && !method.getModifiers().contains(JavaModifier.STATIC)
                                && !method.getModifiers().contains(JavaModifier.PRIVATE)
                                && canOverride(method, declared))
                        .toList();
                if (!declaredHere.isEmpty()) {
                    declaredHere.stream().filter(MethodCalls::isBody).forEach(result::add);
                    break;
                }
            }
        }
        return result;
    }

    private static boolean canOverride(JavaMethod candidate, JavaMethod declared) {
        if (declared == null) return true;
        Set<JavaModifier> modifiers = declared.getModifiers();
        return modifiers.contains(JavaModifier.PUBLIC) || modifiers.contains(JavaModifier.PROTECTED)
                || candidate.getOwner().getPackageName().equals(declared.getOwner().getPackageName());
    }

    private static boolean isOverridable(JavaMethod method) {
        Set<JavaModifier> modifiers = method.getModifiers();
        return !modifiers.contains(JavaModifier.STATIC) && !modifiers.contains(JavaModifier.PRIVATE)
                && !modifiers.contains(JavaModifier.FINAL);
    }

    private static boolean isBody(JavaMethod method) {
        return method.getOwner().isFullyImported() && !method.getModifiers().contains(JavaModifier.ABSTRACT)
                && !method.getModifiers().contains(JavaModifier.NATIVE);
    }
}
