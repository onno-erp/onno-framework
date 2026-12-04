package su.onno.access;

import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.TabularSectionDescriptor;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Evaluates field write policies for generic commands and form metadata. */
public final class FieldWriteAccess {
    private final Map<Class<?>, Map<String, List<String>>> policies = new HashMap<>();
    private final RoleGrants grants;

    public FieldWriteAccess(MetadataRegistry metadata, List<? extends FieldWritePolicy<?>> configurations,
                            RoleGrants grants) {
        this.grants = grants;
        for (FieldWritePolicy<?> policy : configurations) {
            Set<String> paths = new HashSet<>();
            metadata.allCatalogs().stream().filter(c -> c.javaClass().equals(policy.entity()))
                    .forEach(c -> collectPaths(paths, c.attributes(), c.tabularSections()));
            metadata.allDocuments().stream().filter(d -> d.javaClass().equals(policy.entity()))
                    .forEach(d -> collectPaths(paths, d.attributes(), d.tabularSections()));

            var rules = policies.computeIfAbsent(policy.entity(), type -> new HashMap<>());
            policy.fields().forEach((path, roles) -> {
                String where = policy.entity().getName() + "." + path;
                if (!paths.contains(path)) {
                    throw new IllegalArgumentException("Unknown attribute in field write policy: " + where);
                }
                List<String> names = roles.stream().map(RoleKey::name).map(AccessSubject::normalizeRole).toList();
                grants.requireRecognized(where, names);
                if (rules.putIfAbsent(path, names) != null) {
                    throw new IllegalArgumentException("Duplicate field write policy for " + where);
                }
            });
        }
    }

    public boolean isReadOnly(Class<?> entity, String path, AttributeDescriptor attribute, AccessSubject subject) {
        if (subject != null && subject.trusted()) return false;
        if (attribute.readOnly()) return true;
        List<String> roles = policies.getOrDefault(entity, Map.of()).get(path);
        if (roles == null) return false;
        if (subject == null || roles.isEmpty()) return true;
        Set<String> mapped = grants.resolve(subject).roles();
        return roles.stream().noneMatch(role -> subject.roles().contains(role) || mapped.contains(role));
    }

    public Set<String> lockedFields(Class<?> entity, List<AttributeDescriptor> attributes,
                                    List<TabularSectionDescriptor> sections, AccessSubject subject) {
        Set<String> locked = new HashSet<>();
        collectLocked(locked, entity, "", attributes, subject);
        sections.forEach(section -> collectLocked(locked, entity, section.name() + ".", section.attributes(), subject));
        return locked;
    }

    private void collectLocked(Set<String> locked, Class<?> entity, String prefix,
                               List<AttributeDescriptor> attributes, AccessSubject subject) {
        for (var attribute : attributes) {
            String path = prefix + attribute.fieldName();
            if (isReadOnly(entity, path, attribute, subject)) locked.add(path);
        }
    }

    private static void collectPaths(Set<String> paths, List<AttributeDescriptor> attributes,
                                     List<TabularSectionDescriptor> sections) {
        attributes.forEach(attribute -> paths.add(attribute.fieldName()));
        sections.forEach(section -> section.attributes().forEach(
                attribute -> paths.add(section.name() + "." + attribute.fieldName())));
    }
}
