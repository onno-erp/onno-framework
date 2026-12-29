package su.onno.agent.spi;

import org.junit.jupiter.api.Test;
import su.onno.access.AccessSubject;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AgentToolsTest {
    private static final AgentToolContributor.Context CALLER = new AgentToolContributor.Context(
            AccessSubject.user("pat", Set.of("support")), AgentWorkspace.Screen.UNKNOWN, null);

    @Test
    void contributorsCannotShadowEvenDisabledToolsOrEachOther() {
        AgentToolContributor one = ctx -> List.of(lookup("delivery"));
        assertThat(AgentTools.extend(List.of(lookup("find_records")), List.of(one), CALLER))
                .extracting(AgentTool::name).containsExactly("find_records", "delivery");
        assertThatThrownBy(() -> AgentTools.extend(List.of(), List.of(one, one), CALLER))
                .hasMessageContaining("delivery");
        assertThatThrownBy(() -> AgentTools.extend(List.of(lookup("a"), lookup("a")), List.of(), CALLER))
                .hasMessageContaining("Duplicate agent tool name");
        for (String invalid : List.of("propose_actions", "inspect_screen", "oops!", "x".repeat(65))) {
            assertThatThrownBy(() -> AgentTools.extend(List.of(), List.of(ctx -> List.of(lookup(invalid))), CALLER))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining(invalid);
        }
    }

    @Test
    void lookupsCannotInjectNavigationOrChanges() {
        for (var result : List.of(new AgentTool.Result("go", "onno://home"), AgentTool.Result.of("x".repeat(24001)),
                new AgentTool.Result("", null, List.of(AgentChange.save("catalogs/items", "", null, List.of(), Map.of()))))) {
            AgentToolContributor bad = ctx -> List.of(new AgentTool("bad", "Bad", Map.of("type", "object"), args -> result));
            var tools = AgentTools.extend(List.of(), List.of(bad), CALLER);
            assertThatThrownBy(() -> tools.getFirst().handler().apply(Map.of())).hasMessageContaining("only content");
        }
    }

    private static AgentTool lookup(String name) {
        return new AgentTool(name, "Check delivery", Map.of("type", "object"), args -> AgentTool.Result.of("pending"));
    }
}
