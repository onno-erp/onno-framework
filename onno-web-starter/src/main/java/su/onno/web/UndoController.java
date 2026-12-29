package su.onno.web;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import su.onno.access.AccessSubject;
import su.onno.error.InvalidRequestException;
import su.onno.error.http.OnnoProblems;
import su.onno.service.RecordUndo;

import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/**
 * Takes back record writes. A write sent with {@value #HEADER}{@code : true} is answered with an
 * {@code @undo} member; posting its {@code steps} here undoes the write, and the answer's own
 * {@code @undo} redoes it. See {@link RecordUndo}.
 */
@RestController
public class UndoController {

    static final String HEADER = "X-Onno-Undo";

    private final RecordUndo undo;

    public UndoController(RecordUndo undo) {
        this.undo = undo;
    }

    /** {@code steps} are the strings of one or more writes, the latest write first. */
    public record UndoRequest(List<String> steps) {}

    @PostMapping("/api/undo")
    public ResponseEntity<Object> undo(@RequestBody UndoRequest request, AccessSubject subject) {
        if (request.steps() == null || request.steps().isEmpty() || request.steps().contains(null)) {
            throw new InvalidRequestException("steps is required");
        }
        try {
            return ResponseEntity.ok(undo.undo(request.steps(), subject));
        } catch (RecordUndo.PartialUndoException partial) {
            // The problem also says what was done, so the client can offer to take that back.
            ProblemDetail problem = OnnoProblems.create(HttpStatus.CONFLICT, partial.code(), partial.getMessage());
            partial.answer().forEach(problem::setProperty);
            return ResponseEntity.status(HttpStatus.CONFLICT).body(problem);
        }
    }

    /** Runs a write, recorded when the request asks for it. */
    static Map<String, Object> recording(RecordUndo undo, AccessSubject subject, Supplier<Map<String, Object>> write) {
        boolean asked = undo != null && RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes request
                && "true".equalsIgnoreCase(request.getRequest().getHeader(HEADER));
        return asked ? undo.recording(subject, write) : write.get();
    }
}
