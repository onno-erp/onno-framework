package su.onno.web;

import java.math.BigDecimal;
import java.security.Principal;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import su.onno.access.RecordAccessPolicy;
import su.onno.access.RecordPolicies;
import su.onno.access.RecordScope;
import su.onno.access.RoleGrants;
import su.onno.access.RoleKey;
import su.onno.annotations.AccumulationRegister;
import su.onno.annotations.Catalog;
import su.onno.annotations.Dimension;
import su.onno.annotations.Resource;
import su.onno.error.InsufficientBalanceException;
import su.onno.model.AccumulationType;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.AccumulationRecord;
import su.onno.model.CatalogObject;
import su.onno.service.AccessService;
import su.onno.service.AccessSubjectResolver;

import static org.assertj.core.api.Assertions.assertThat;

class RegisterBalanceDisclosureTest {

    @AccumulationRegister(name = "DisclosedStock", type = AccumulationType.BALANCE)
    static class Stock extends AccumulationRecord {
        @Dimension private String site;
        @Resource private BigDecimal quantity;
    }

    @Catalog(name = "DisclosureSites")
    static class Site extends CatalogObject {
    }

    private enum TestRole implements RoleKey { STOREKEEPER, CLERK, BRANCH }

    private static final RoleGrants GRANTS = RoleGrants.of(TestRole.class)
            .role(TestRole.STOREKEEPER, role -> role.read(Stock.class))
            .role(TestRole.CLERK, role -> role.read(Site.class))
            .role(TestRole.BRANCH, role -> role.read(Stock.class));

    private static final InsufficientBalanceException FAILURE = new InsufficientBalanceException(
            "Insufficient quantity", "DisclosedStock", Map.of("site", "eu"), "quantity", BigDecimal.ONE);

    private final MetadataRegistry registry = registry();

    @Test
    void admitsOnlyACallerWhoMayReadTheWholeRegister() {
        RegisterBalanceDisclosure disclosure = disclosure(GRANTS);

        assertThat(disclosure.disclose(FAILURE, user("keeper", TestRole.STOREKEEPER))).isTrue();
        // May post, may not read the register: the shortfall would give its balance away.
        assertThat(disclosure.disclose(FAILURE, user("clerk", TestRole.CLERK))).isFalse();
        // Reads only some of the register's records: the failing key may be outside them.
        assertThat(disclosure.disclose(FAILURE, user("branch", TestRole.BRANCH))).isFalse();
        assertThat(disclosure.disclose(FAILURE, null)).isFalse();
        assertThat(disclosure.disclose(new InsufficientBalanceException("Insufficient quantity", "Unknown",
                Map.of(), "quantity", BigDecimal.ONE), user("keeper", TestRole.STOREKEEPER))).isFalse();
    }

    @Test
    void admitsEverySignedInUserInOpenMode() {
        RegisterBalanceDisclosure open = disclosure(null);

        assertThat(open.disclose(FAILURE, user("anyone"))).isTrue();
    }

    /** The bean as {@code UiAutoConfiguration} builds it, over real grants and record policies; open mode without grants. */
    private RegisterBalanceDisclosure disclosure(RoleGrants grants) {
        AccessService access = grants == null ? new AccessService(registry) : new AccessService(registry, grants);
        RecordPolicies policies = grants == null ? RecordPolicies.none(registry) : new RecordPolicies(registry,
                List.of(RecordAccessPolicy.forRegister(Stock.class).appliesTo(TestRole.BRANCH.name())
                        .read(RecordScope.eq("site", "eu"))), grants);
        return new RegisterBalanceDisclosure(registry, access, policies,
                new AccessSubjectResolver(access, null, List::of));
    }

    private static Principal user(String name, TestRole... roles) {
        return UsernamePasswordAuthenticationToken.authenticated(name, "", java.util.Arrays.stream(roles)
                .map(role -> new SimpleGrantedAuthority("ROLE_" + role.name())).toList());
    }

    private static MetadataRegistry registry() {
        MetadataRegistry registry = new MetadataRegistry();
        MetadataScanner scanner = new MetadataScanner(new DefaultNamingStrategy());
        registry.registerAccumulation(scanner.scanRegister(Stock.class));
        registry.registerCatalog(scanner.scan(Site.class));
        return registry;
    }
}
