package su.onno.web;

import java.security.Principal;

import su.onno.access.AccessMode;
import su.onno.access.AccessSubject;
import su.onno.access.RecordPolicies;
import su.onno.error.InsufficientBalanceException;
import su.onno.error.http.BalanceDisclosure;
import su.onno.metadata.AccumulationRegisterDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.service.AccessService;
import su.onno.service.AccessSubjectResolver;

/**
 * Shows an insufficient-balance failure's key and shortfall to a caller who may read the whole
 * register: its {@code RoleGrants} read right and no record policy narrowing it. A poster without
 * that right, or one who sees only some of the register's records, gets the problem without them,
 * because the shortfall gives away the balance.
 */
final class RegisterBalanceDisclosure implements BalanceDisclosure {

    private final MetadataRegistry registry;
    private final AccessService access;
    private final RecordPolicies policies;
    private final AccessSubjectResolver subjects;

    RegisterBalanceDisclosure(MetadataRegistry registry, AccessService access, RecordPolicies policies,
                              AccessSubjectResolver subjects) {
        this.registry = registry;
        this.access = access;
        this.policies = policies;
        this.subjects = subjects;
    }

    @Override
    public boolean disclose(InsufficientBalanceException failure, Principal caller) {
        AccumulationRegisterDescriptor register = registry.allRegisters().stream()
                .filter(candidate -> candidate.logicalName().equals(failure.register()))
                .findFirst().orElse(null);
        if (register == null) {
            return false;
        }
        AccessSubject subject = subjects.resolve(caller);
        return access.canRead(subject, register)
                && !policies.isScoped(register.javaClass(), subject, AccessMode.READ);
    }
}
