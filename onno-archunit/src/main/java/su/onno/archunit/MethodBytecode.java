package su.onno.archunit;

import com.tngtech.archunit.core.domain.AccessTarget.CodeUnitAccessTarget;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaCodeUnit;
import com.tngtech.archunit.core.domain.JavaCodeUnitAccess;
import com.tngtech.archunit.core.domain.JavaField;
import com.tngtech.archunit.core.domain.JavaFieldAccess;
import com.tngtech.archunit.core.domain.JavaMethodCall;
import com.tngtech.archunit.core.domain.JavaMethodReference;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.Handle;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;
import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.FieldInsnNode;
import org.objectweb.asm.tree.InvokeDynamicInsnNode;
import org.objectweb.asm.tree.JumpInsnNode;
import org.objectweb.asm.tree.LineNumberNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.objectweb.asm.tree.VarInsnNode;
import org.objectweb.asm.tree.analysis.Analyzer;
import org.objectweb.asm.tree.analysis.AnalyzerException;
import org.objectweb.asm.tree.analysis.Frame;
import org.objectweb.asm.tree.analysis.SourceInterpreter;
import org.objectweb.asm.tree.analysis.SourceValue;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/** Operand and loop information that ArchUnit's access model does not expose. */
final class MethodBytecode {
    private static final String PAGE = OnnoRules.KEYSET_PAGE.replace('.', '/');
    private final Map<JavaClass, Map<String, Body>> classes = new HashMap<>();

    boolean canDispatch(JavaCodeUnitAccess<?> access) {
        var sites = sites(access);
        return sites.isEmpty() || sites.stream().anyMatch(Site::isVirtual);
    }

    boolean hasInjectedReceiver(JavaCodeUnitAccess<?> access) {
        List<Site> sites = sites(access);
        return !sites.isEmpty() && sites.stream().allMatch(site -> {
            SourceValue receiver = site.receiver();
            return receiver != null && !receiver.insns.isEmpty() && receiver.insns.stream().allMatch(source ->
                    source instanceof FieldInsnNode field && field.getOpcode() == Opcodes.GETFIELD
                            && isThis(site.body().operand(field, 0), site.body())
                            && isInjected(field, access.getOriginOwner()));
        });
    }

    private boolean isInjected(FieldInsnNode field, JavaClass accessOwner) {
        String owner = field.owner.replace('/', '.');
        return accessOwner.getAllClassesSelfIsAssignableTo().stream()
                .filter(type -> type.getName().equals(owner))
                .flatMap(type -> type.getClassHierarchy().stream())
                .flatMap(type -> type.tryGetField(field.name).stream())
                .filter(candidate -> typeDescriptor(candidate.getRawType()).equals(field.desc))
                .findFirst().filter(this::isInjected).isPresent();
    }

    private boolean isInjected(JavaField field) {
        List<JavaFieldAccess> writes = field.getAccessesToSelf().stream()
                .filter(access -> access.getAccessType() == JavaFieldAccess.AccessType.SET)
                .toList();
        if (writes.isEmpty()) {
            return field.isAnnotatedWith("org.springframework.beans.factory.annotation.Autowired")
                    || field.isAnnotatedWith("jakarta.inject.Inject")
                    || field.isAnnotatedWith("javax.inject.Inject")
                    || field.isAnnotatedWith("jakarta.annotation.Resource")
                    || field.isAnnotatedWith("javax.annotation.Resource");
        }
        return field.getOwner().isMetaAnnotatedWith("org.springframework.stereotype.Component")
                && writes.stream().allMatch(write -> write.getOrigin().isConstructor()
                        && body(write.getOrigin()).filter(body -> body.assignsFromConstructorParameter(field, write))
                        .isPresent());
    }

    private static boolean isThis(SourceValue receiver, Body body) {
        return receiver != null && (body.method.access & Opcodes.ACC_STATIC) == 0
                && receiver.insns.size() == 1
                && receiver.insns.iterator().next() instanceof Parameter parameter && parameter.var == 0;
    }

    boolean readsRowsInCursorLoop(JavaCodeUnitAccess<?> access) {
        if (!(access instanceof JavaMethodCall)) return false;
        List<Site> sites = sites(access);
        return !sites.isEmpty() && sites.stream().allMatch(site -> site.body().advancesCursor(site));
    }

    boolean mayRunInline(JavaCodeUnitAccess<?> access) {
        if (!access.isDeclaredInLambda() && !(access instanceof JavaMethodReference)) return true;
        var bodies = classes.computeIfAbsent(access.getOriginOwner(), MethodBytecode::readClass);
        var sites = sites(access);
        return sites.isEmpty() || sites.stream()
                .filter(site -> !access.isDeclaredInLambda() || mayRunLambda(site.body(), bodies))
                .anyMatch(site -> !(access instanceof JavaMethodReference)
                        || site.body().usesCallback(site.instruction(), bodies, new HashSet<>()));
    }

    private static boolean mayRunLambda(Body lambda, Map<String, Body> bodies) {
        if (lambda.runsInline == null) {
            lambda.runsInline = bodies.values().stream().anyMatch(enclosing -> {
                for (AbstractInsnNode instruction : enclosing.method.instructions) {
                    if (instruction instanceof InvokeDynamicInsnNode dynamic
                            && lambdaHandle(dynamic).filter(handle -> handle.getOwner().equals(lambda.owner)
                                    && handle.getName().equals(lambda.method.name)
                                    && handle.getDesc().equals(lambda.method.desc)).isPresent()
                            && enclosing.usesCallback(instruction, bodies, new HashSet<>())) {
                        return true;
                    }
                }
                return false;
            });
        }
        return lambda.runsInline;
    }

    private static Optional<Handle> lambdaHandle(InvokeDynamicInsnNode dynamic) {
        if (dynamic.bsm.getOwner().equals("java/lang/invoke/LambdaMetafactory")
                && dynamic.bsmArgs[1] instanceof Handle handle) {
            return Optional.of(handle);
        }
        return Optional.empty();
    }

    private List<Site> sites(JavaCodeUnitAccess<?> access) {
        CodeUnitAccessTarget target = access.getTarget();
        String owner = target.getOwner().getName().replace('.', '/');
        String descriptor = descriptor(target.getRawParameterTypes(), target.getRawReturnType());
        var bodies = classes.computeIfAbsent(access.getOriginOwner(), MethodBytecode::readClass);
        if (access.isDeclaredInLambda()) {
            return bodies.values().stream()
                    .filter(body -> body.method.name.startsWith("lambda$" + access.getOrigin().getName() + "$"))
                    .flatMap(body -> body.sites(access, owner, descriptor).stream())
                    .toList();
        }
        return body(access.getOrigin()).map(body -> body.sites(access, owner, descriptor)).orElseGet(List::of);
    }

    private Optional<Body> body(JavaCodeUnit method) {
        return Optional.ofNullable(classes.computeIfAbsent(method.getOwner(), MethodBytecode::readClass)
                .get(method.getName() + descriptor(method.getRawParameterTypes(), method.getRawReturnType())));
    }

    private static String descriptor(List<JavaClass> parameters, JavaClass returnType) {
        Type[] arguments = parameters.stream().map(type -> Type.getType(typeDescriptor(type))).toArray(Type[]::new);
        return Type.getMethodDescriptor(Type.getType(typeDescriptor(returnType)), arguments);
    }

    private static String typeDescriptor(JavaClass type) {
        if (type.isArray()) return "[" + typeDescriptor(type.getComponentType());
        String name = type.getName().replace('.', '/');
        return switch (name) {
            case "void" -> "V";
            case "boolean" -> "Z";
            case "byte" -> "B";
            case "char" -> "C";
            case "short" -> "S";
            case "int" -> "I";
            case "long" -> "J";
            case "float" -> "F";
            case "double" -> "D";
            default -> "L" + name + ";";
        };
    }

    private static Map<String, Body> readClass(JavaClass owner) {
        var bodies = new HashMap<String, Body>();
        owner.getSource().ifPresent(source -> {
            // Use the bytes actually imported by ArchUnit, which may be off the test classpath.
            try (var stream = source.getUri().toURL().openStream()) {
                var clazz = new ClassNode();
                new ClassReader(stream).accept(clazz, ClassReader.SKIP_FRAMES);
                for (MethodNode method : clazz.methods) {
                    bodies.put(method.name + method.desc, new Body(clazz.name, method));
                }
            } catch (IOException e) {
                throw new IllegalStateException("Cannot read imported bytecode for " + owner.getName(), e);
            }
        });
        return bodies;
    }

    private record Site(Body body, AbstractInsnNode instruction, int opcode, int arguments) {
        boolean isVirtual() {
            return opcode == Opcodes.INVOKEVIRTUAL || opcode == Opcodes.INVOKEINTERFACE;
        }

        SourceValue receiver() {
            if (!isVirtual()) return null;
            if (instruction instanceof InvokeDynamicInsnNode) {
                // A bound reference captures the receiver as its first argument.
                return arguments == 0 ? null : body.operand(instruction, arguments - 1);
            }
            return body.operand(instruction, arguments);
        }
    }

    private static final class Body {
        private final String owner;
        private final MethodNode method;
        private Frame<SourceValue>[] frames;
        private Boolean runsInline;

        Body(String owner, MethodNode method) {
            this.owner = owner;
            this.method = method;
        }

        List<Site> sites(JavaCodeUnitAccess<?> access, String targetOwner, String descriptor) {
            var sites = new ArrayList<Site>();
            int line = 0;
            for (AbstractInsnNode instruction : method.instructions) {
                if (instruction instanceof LineNumberNode number) line = number.line;
                if (line != access.getLineNumber()) continue;
                if (access instanceof JavaMethodReference
                        && instruction instanceof InvokeDynamicInsnNode dynamic) {
                    Handle handle = lambdaHandle(dynamic)
                            .filter(candidate -> matches(access, targetOwner, descriptor,
                                    candidate.getOwner(), candidate.getName(), candidate.getDesc()))
                            .orElse(null);
                    if (handle == null) continue;
                    int opcode = switch (handle.getTag()) {
                        case Opcodes.H_INVOKEVIRTUAL -> Opcodes.INVOKEVIRTUAL;
                        case Opcodes.H_INVOKEINTERFACE -> Opcodes.INVOKEINTERFACE;
                        default -> Opcodes.INVOKESPECIAL;
                    };
                    sites.add(new Site(this, instruction, opcode, Type.getArgumentTypes(dynamic.desc).length));
                }
                if (!(access instanceof JavaMethodReference) && instruction instanceof MethodInsnNode call
                        && matches(access, targetOwner, descriptor, call.owner, call.name, call.desc)) {
                    sites.add(new Site(this, instruction, call.getOpcode(), Type.getArgumentTypes(call.desc).length));
                }
            }
            return sites;
        }

        private static boolean matches(JavaCodeUnitAccess<?> access, String targetOwner, String descriptor,
                String owner, String name, String desc) {
            return owner.equals(targetOwner) && name.equals(access.getName()) && desc.equals(descriptor);
        }

        /** A callback can be invoked here, forwarded to a helper, or captured for later use. */
        boolean usesCallback(AbstractInsnNode origin, Map<String, Body> bodies, Set<ParameterUse> visited) {
            for (AbstractInsnNode instruction : method.instructions) {
                if (!(instruction instanceof MethodInsnNode call)) continue;
                Type[] arguments = Type.getArgumentTypes(call.desc);
                boolean isStatic = call.getOpcode() == Opcodes.INVOKESTATIC;
                if (!isStatic && comesFrom(operand(call, arguments.length), origin)) return true;
                int local = isStatic ? 0 : 1;
                for (int argument = 0; argument < arguments.length; argument++) {
                    if (comesFrom(operand(call, arguments.length - 1 - argument), origin)) {
                        Body helper = call.owner.equals(owner) ? bodies.get(call.name + call.desc) : null;
                        if (helper == null || helper.mayInvokeParameter(local, bodies, visited)) return true;
                    }
                    local += arguments[argument].getSize();
                }
            }
            return false;
        }

        private boolean mayInvokeParameter(int local, Map<String, Body> bodies, Set<ParameterUse> visited) {
            if (method.instructions.size() == 0) return true;
            if (!visited.add(new ParameterUse(this, local))) return false;
            initializeFrames();
            SourceValue parameter = frames[0].getLocal(local);
            return parameter.insns.stream().anyMatch(origin -> {
                for (AbstractInsnNode instruction : method.instructions) {
                    if (instruction.getOpcode() == Opcodes.ARETURN && comesFrom(operand(instruction, 0), origin)) {
                        return true;
                    }
                }
                return usesCallback(origin, bodies, visited);
            });
        }

        private static boolean comesFrom(SourceValue value, AbstractInsnNode origin) {
            return value != null && value.insns.contains(origin);
        }

        boolean assignsFromConstructorParameter(JavaField field, JavaFieldAccess access) {
            int line = 0;
            boolean found = false;
            for (AbstractInsnNode instruction : method.instructions) {
                if (instruction instanceof LineNumberNode number) line = number.line;
                if (line != access.getLineNumber() || !(instruction instanceof FieldInsnNode write)
                        || write.getOpcode() != Opcodes.PUTFIELD || !write.name.equals(field.getName())) {
                    continue;
                }
                found = true;
                SourceValue value = operand(write, 0);
                if (!isThis(operand(write, 1), this) || value == null || value.insns.isEmpty()
                        || !value.insns.stream().allMatch(source -> source instanceof Parameter parameter
                                && parameter.var != 0)) {
                    return false;
                }
            }
            return found;
        }

        boolean advancesCursor(Site rows) {
            SourceValue page = rows.receiver();
            if (!comesFromPageFetches(page)) return false;
            // A prefetched page can be consumed before the fetch that carries the loop cursor.
            for (AbstractInsnNode instruction : method.instructions) {
                if (isPageFetch(instruction) && takesCursorInLoop((MethodInsnNode) instruction, rows, page)) {
                    return true;
                }
            }
            return false;
        }

        private static boolean comesFromPageFetches(SourceValue value) {
            return value != null && !value.insns.isEmpty() && value.insns.stream().allMatch(Body::isPageFetch);
        }

        private static boolean isPageFetch(AbstractInsnNode instruction) {
            return instruction instanceof MethodInsnNode call
                    && Type.getReturnType(call.desc).equals(Type.getObjectType(PAGE));
        }

        private boolean takesCursorInLoop(MethodInsnNode fetch, Site rows, SourceValue page) {
            for (int argument = 0; argument < Type.getArgumentTypes(fetch.desc).length; argument++) {
                SourceValue cursor = operand(fetch, argument);
                if (cursor != null && cursor.insns.stream().anyMatch(source -> source instanceof MethodInsnNode next
                        && next.owner.equals(PAGE) && next.name.equals("nextCursor")
                        && readsPagesInLoop(rows, page, fetch, next))) {
                    return true;
                }
            }
            return false;
        }

        private boolean readsPagesInLoop(Site rows, SourceValue page, MethodInsnNode fetch, MethodInsnNode next) {
            SourceValue cursorPage = operand(next, 0);
            if (!comesFromPageFetches(cursorPage) || !cursorPage.insns.contains(fetch)
                    || !cursorPage.insns.containsAll(page.insns)) {
                return false;
            }
            int fetchIndex = method.instructions.indexOf(fetch);
            int advance = method.instructions.indexOf(next);
            int rowsIndex = method.instructions.indexOf(rows.instruction());
            for (AbstractInsnNode instruction : method.instructions) {
                if (!(instruction instanceof JumpInsnNode jump)) continue;
                int start = method.instructions.indexOf(jump.label);
                int end = method.instructions.indexOf(jump);
                if (start > Math.min(fetchIndex, advance) || end <= Math.max(fetchIndex, advance)) continue;
                if (start <= rowsIndex && rowsIndex < end && page.insns.contains(fetch)) return true;
                // The first page may be read before the loop only if subsequent pages are read inside it.
                if (rowsIndex < start && readsFetchedRows(start, end, fetch, cursorPage)) {
                    return true;
                }
            }
            return false;
        }

        private boolean readsFetchedRows(int start, int end, MethodInsnNode fetch, SourceValue cursorPage) {
            for (int index = start; index < end; index++) {
                if (method.instructions.get(index) instanceof MethodInsnNode rows
                        && rows.owner.equals(PAGE) && rows.name.equals("rows")) {
                    SourceValue page = operand(rows, 0);
                    if (comesFrom(page, fetch) && cursorPage.insns.containsAll(page.insns)) return true;
                }
            }
            return false;
        }

        private SourceValue operand(AbstractInsnNode instruction, int fromTop) {
            initializeFrames();
            Frame<SourceValue> frame = frames[method.instructions.indexOf(instruction)];
            return frame == null || frame.getStackSize() <= fromTop
                    ? null : frame.getStack(frame.getStackSize() - 1 - fromTop);
        }

        private void initializeFrames() {
            if (frames == null) {
                try {
                    frames = new Analyzer<>(new Origins()).analyze(owner, method);
                } catch (AnalyzerException e) {
                    throw new IllegalStateException("Cannot analyze " + owner + "." + method.name, e);
                }
            }
        }
    }

    private record ParameterUse(Body body, int local) {
    }

    /** Keep origins through local aliases and casts. Give each incoming parameter its own origin. */
    private static final class Origins extends SourceInterpreter {
        Origins() {
            super(Opcodes.ASM9);
        }

        @Override
        public SourceValue newParameterValue(boolean instanceMethod, int local, Type type) {
            return new SourceValue(type.getSize(), new Parameter(local));
        }

        @Override
        public SourceValue copyOperation(AbstractInsnNode instruction, SourceValue value) {
            return value;
        }

        @Override
        public SourceValue unaryOperation(AbstractInsnNode instruction, SourceValue value) {
            return instruction.getOpcode() == Opcodes.CHECKCAST ? value : super.unaryOperation(instruction, value);
        }
    }

    private static final class Parameter extends VarInsnNode {
        Parameter(int local) {
            super(Opcodes.ALOAD, local);
        }
    }
}
