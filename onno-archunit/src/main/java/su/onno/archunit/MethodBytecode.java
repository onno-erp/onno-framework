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
import java.util.List;
import java.util.Map;
import java.util.Optional;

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
                        && instruction instanceof InvokeDynamicInsnNode dynamic
                        && dynamic.bsm.getOwner().equals("java/lang/invoke/LambdaMetafactory")
                        && dynamic.bsmArgs[1] instanceof Handle handle
                        && matches(access, targetOwner, descriptor, handle.getOwner(), handle.getName(), handle.getDesc())) {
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
            if (page == null || page.insns.isEmpty()) return false;
            for (AbstractInsnNode source : page.insns) {
                if (!(source instanceof MethodInsnNode fetch)
                        || !Type.getReturnType(fetch.desc).equals(Type.getObjectType(PAGE))) {
                    return false;
                }
            }
            return page.insns.stream().map(MethodInsnNode.class::cast)
                    .anyMatch(fetch -> takesCursorInLoop(fetch, rows, page));
        }

        private boolean takesCursorInLoop(MethodInsnNode fetch, Site rows, SourceValue page) {
            int fetchIndex = method.instructions.indexOf(fetch);
            int rowsIndex = method.instructions.indexOf(rows.instruction());
            for (int argument = 0; argument < Type.getArgumentTypes(fetch.desc).length; argument++) {
                SourceValue cursor = operand(fetch, argument);
                if (cursor != null && cursor.insns.stream().anyMatch(source -> source instanceof MethodInsnNode next
                        && next.owner.equals(PAGE) && next.name.equals("nextCursor")
                        && page.equals(operand(next, 0)) && sharesLoop(fetchIndex, rowsIndex, next))) {
                    return true;
                }
            }
            return false;
        }

        private boolean sharesLoop(int fetch, int rows, MethodInsnNode next) {
            int advance = method.instructions.indexOf(next);
            int first = Math.min(fetch, Math.min(rows, advance));
            int last = Math.max(fetch, Math.max(rows, advance));
            for (AbstractInsnNode instruction : method.instructions) {
                if (instruction instanceof JumpInsnNode jump
                        && method.instructions.indexOf(jump.label) <= first
                        && method.instructions.indexOf(jump) > last) {
                    return true;
                }
            }
            return false;
        }

        private SourceValue operand(AbstractInsnNode instruction, int fromTop) {
            if (frames == null) {
                try {
                    frames = new Analyzer<>(new Origins()).analyze(owner, method);
                } catch (AnalyzerException e) {
                    throw new IllegalStateException("Cannot analyze " + owner + "." + method.name, e);
                }
            }
            Frame<SourceValue> frame = frames[method.instructions.indexOf(instruction)];
            return frame == null || frame.getStackSize() <= fromTop
                    ? null : frame.getStack(frame.getStackSize() - 1 - fromTop);
        }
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
