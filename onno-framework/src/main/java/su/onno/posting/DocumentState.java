package su.onno.posting;

import su.onno.error.FrameworkException;
import su.onno.model.DocumentObject;
import su.onno.model.TabularSectionRow;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collection;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The fields of a document as they were before {@code handlePosting}, so that running it again
 * starts from the same document. Covers every instance field of the document and of its
 * tabular-section rows, and the elements of their collections and maps. A mutable object of another
 * type is restored as a reference only: what {@code handlePosting} changed inside it stays changed.
 */
final class DocumentState {

    private static final ClassValue<List<Field>> FIELDS = new ClassValue<>() {
        @Override
        protected List<Field> computeValue(Class<?> type) {
            List<Field> fields = new ArrayList<>();
            for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
                for (Field field : c.getDeclaredFields()) {
                    if (Modifier.isStatic(field.getModifiers())) continue;
                    field.setAccessible(true);
                    fields.add(field);
                }
            }
            return fields;
        }
    };

    private final Map<Object, Object[]> objects = new IdentityHashMap<>();
    private final Map<Collection<Object>, List<Object>> collections = new IdentityHashMap<>();
    private final Map<Map<Object, Object>, Map<Object, Object>> maps = new IdentityHashMap<>();

    private DocumentState() {
    }

    static DocumentState capture(DocumentObject document) {
        DocumentState state = new DocumentState();
        state.add(document);
        return state;
    }

    @SuppressWarnings("unchecked")
    private void add(Object target) {
        List<Field> fields = FIELDS.get(target.getClass());
        Object[] values = new Object[fields.size()];
        if (objects.put(target, values) != null) return;
        for (int i = 0; i < values.length; i++) {
            Object value = read(fields.get(i), target);
            values[i] = value;
            if (value instanceof Collection<?> collection) {
                collections.put((Collection<Object>) collection, new ArrayList<>(collection));
                for (Object element : collection) {
                    if (element instanceof TabularSectionRow && !objects.containsKey(element)) add(element);
                }
            } else if (value instanceof Map<?, ?> map) {
                maps.put((Map<Object, Object>) map, new LinkedHashMap<>(map));
            }
        }
    }

    void restore() {
        objects.forEach((target, values) -> {
            List<Field> fields = FIELDS.get(target.getClass());
            for (int i = 0; i < values.length; i++) {
                Field field = fields.get(i);
                if (!Modifier.isFinal(field.getModifiers())) write(field, target, values[i]);
            }
        });
        // An unmodifiable collection cannot have changed, so only changed ones are written.
        collections.forEach((collection, elements) -> {
            if (sameElements(collection, elements)) return;
            if (collection instanceof List<Object> list && list.size() == elements.size()) {
                for (int i = 0; i < elements.size(); i++) list.set(i, elements.get(i));
                return;
            }
            collection.clear();
            collection.addAll(elements);
        });
        maps.forEach((map, entries) -> {
            if (map.equals(entries)) return;
            map.clear();
            map.putAll(entries);
        });
    }

    private static boolean sameElements(Collection<Object> collection, List<Object> elements) {
        if (collection.size() != elements.size()) return false;
        int i = 0;
        for (Object element : collection) {
            if (element != elements.get(i++)) return false;
        }
        return true;
    }

    private static Object read(Field field, Object target) {
        try {
            return field.get(target);
        } catch (IllegalAccessException e) {
            throw new FrameworkException("Cannot read " + field, e);
        }
    }

    private static void write(Field field, Object target, Object value) {
        try {
            field.set(target, value);
        } catch (IllegalAccessException e) {
            throw new FrameworkException("Cannot restore " + field, e);
        }
    }
}
