package su.onno.agent.spi;

/**
 * What the agent chat's model may do, chosen by the user within the application's limit
 * ({@code onno.agent.permissions.*}). It only ever narrows: the user's own rights apply to everything.
 *
 * @param save     create and change records
 * @param post     post and unpost documents
 * @param delete   delete records and restore deleted ones
 * @param commands run the application's commands
 */
public record AgentPermissions(Level save, Level post, Level delete, Level commands) {

    /** In ascending order. */
    public enum Level {
        /** Never. */
        OFF,
        /** The user confirms each proposal. */
        ASK,
        /**
         * At once, without asking. Text in a record or an attached file can mislead a model, and here
         * nobody checks what it does because of that.
         */
        AUTOMATIC
    }

    public static final AgentPermissions ASK = new AgentPermissions(null, null, null, null);

    /** A level that is not given is {@link Level#ASK}. */
    public AgentPermissions {
        save = save == null ? Level.ASK : save;
        post = post == null ? Level.ASK : post;
        delete = delete == null ? Level.ASK : delete;
        commands = commands == null ? Level.ASK : commands;
    }

    public Level of(AgentChange.Action action) {
        return switch (action) {
            case SAVE -> save;
            case POST, UNPOST -> post;
            case DELETE, RESTORE -> delete;
            case COMMAND -> commands;
        };
    }

    /** The lower level of the two for each kind of action. */
    public AgentPermissions within(AgentPermissions limit) {
        return new AgentPermissions(lower(save, limit.save), lower(post, limit.post), lower(delete, limit.delete),
                lower(commands, limit.commands));
    }

    private static Level lower(Level one, Level other) {
        return one.compareTo(other) <= 0 ? one : other;
    }
}
