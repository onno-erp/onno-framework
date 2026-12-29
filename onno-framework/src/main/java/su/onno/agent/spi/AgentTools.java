package su.onno.agent.spi;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** Composes a fresh tool list for one caller. A name must have exactly one meaning per run. */
public final class AgentTools {
    private static final Pattern NAME = Pattern.compile("[a-zA-Z0-9_-]{1,64}");
    private static final Set<String> RESERVED = Set.of("describe_entity", "find_records", "get_record",
            "summarize_records", "read_balance", "open_in_app", "propose_actions", "propose_changes",
            "inspect_screen", "propose_screen_action");

    private AgentTools() {}

    /** Returns the built-ins followed by contributed lookups in registration order. */
    public static List<AgentTool> extend(Collection<AgentTool> builtIns, List<AgentToolContributor> contributors,
                                         AgentToolContributor.Context context) {
        var tools = new ArrayList<>(builtIns);
        var names = new HashSet<String>();
        for (var tool : builtIns) {
            if (!names.add(tool.name())) throw new IllegalArgumentException("Duplicate agent tool name: " + tool.name());
        }
        names.addAll(RESERVED);
        for (var contributor : contributors) {
            for (var tool : contributor.tools(context)) {
                if (tool.name() == null || !NAME.matcher(tool.name()).matches()
                        || tool.description() == null || tool.description().isBlank()
                        || tool.parameters() == null || !"object".equals(tool.parameters().get("type"))
                        || tool.handler() == null) {
                    throw new IllegalArgumentException("Invalid agent lookup " + tool.name()
                            + ". Supply a 1–64 character function name, description, object schema and handler.");
                }
                if (!names.add(tool.name())) {
                    throw new IllegalArgumentException("Duplicate or reserved agent tool name: " + tool.name());
                }
                tools.add(new AgentTool(tool.name(), tool.description(), tool.parameters(), arguments -> {
                    var result = tool.handler().apply(arguments);
                    if (result == null || result.content() == null || result.content().length() > 24_000
                            || result.openLink() != null || !result.changes().isEmpty()) {
                        throw new IllegalStateException("AgentToolContributor lookups must return only content up to 24000 characters");
                    }
                    return result;
                }));
            }
        }
        return List.copyOf(tools);
    }
}
