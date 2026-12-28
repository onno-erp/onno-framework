package su.onno.agent.spi;

import java.io.Serializable;
import java.util.List;
import java.util.Map;

/**
 * One thing the agent chat's model wants done to a record, or has done where the user allowed it to act
 * without asking ({@link AgentPermissions}). A proposal does nothing until the user has seen it and
 * confirms it, see {@link AgentWorkspace#apply}.
 *
 * @param entity  route of the entity ({@code documents/orders})
 * @param title   what the record is called; empty for a new one without a name yet
 * @param link    the record's {@code onno://} link, or {@code null} for one that does not exist yet and
 *                for a command on the entity as a whole
 * @param label   the command's title, or {@code null} for every other action
 * @param fields  what the user is shown before deciding: every value that will be written or handed to the command
 * @param values  the same in the workspace's own form; it holds only serializable values
 * @param message what the application said about it: the result of a command, or why it was refused (empty
 *                when the reason is unknown); {@code null} when there is nothing to say
 * @param undo    what takes a finished change back, or {@code null} when nothing does
 */
public record AgentChange(Action action, String entity, String title, String link, String label, List<Field> fields,
                          Map<String, Object> values, State state, String message, AgentChange undo) implements Serializable {

    public enum Action {
        /** Creates the record, or changes the one {@code link} names. */
        SAVE, POST, UNPOST, DELETE,
        /** Takes back a deletion. */
        RESTORE, COMMAND
    }

    public enum State { PROPOSED, DONE, UNDONE }

    /**
     * @param label  the field's name on the form
     * @param value  the new value as the user reads it; empty when the field is cleared
     * @param before the value it replaces, or {@code null} for a new record
     */
    public record Field(String label, String value, String before) implements Serializable {
    }

    /** A proposal to create or change a record. */
    public static AgentChange save(String entity, String title, String link, List<Field> fields, Map<String, Object> values) {
        return new AgentChange(Action.SAVE, entity, title, link, null, fields, values, State.PROPOSED, null, null);
    }

    /** A proposal to do something to a record as it is. */
    public static AgentChange of(Action action, String entity, String title, String link, Map<String, Object> values) {
        return new AgentChange(action, entity, title, link, null, List.of(), values, State.PROPOSED, null, null);
    }

    /** This change, carried out. */
    public AgentChange done(String title, String link, String message, AgentChange undo) {
        return new AgentChange(action, entity, title, link, label, fields, values, State.DONE, message, undo);
    }

    /** This change, taken back. */
    public AgentChange undone() {
        return new AgentChange(action, entity, title, link, label, fields, values, State.UNDONE, null, null);
    }

    /** This change as it was, with the reason why it could not be carried out or taken back. */
    public AgentChange refused(String reason) {
        return new AgentChange(action, entity, title, link, label, fields, values, state, reason == null ? "" : reason, undo);
    }

    public boolean undoable() {
        return state == State.DONE && undo != null;
    }
}
