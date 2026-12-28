package su.onno.access;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import su.onno.annotations.Attribute;
import su.onno.annotations.Catalog;
import su.onno.annotations.Document;
import su.onno.annotations.TabularSection;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.DocumentDescriptor;
import su.onno.metadata.MetadataRegistry;
import su.onno.metadata.MetadataScanner;
import su.onno.model.CatalogObject;
import su.onno.model.DocumentObject;
import su.onno.model.TabularSectionRow;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FieldWriteAccessTest {

    enum AppRole implements RoleKey { CLERK, MANAGER, ADMIN }

    enum OtherRole implements RoleKey { EXTERNAL }

    @Catalog(name = "FwaProducts")
    public static class Product extends CatalogObject {
        @Attribute(readOnly = true)
        private String externalId;
        @Attribute
        private BigDecimal basePrice;
        @Attribute
        private String title;

        public String getExternalId() {
            return externalId;
        }

        public BigDecimal getBasePrice() {
            return basePrice;
        }
    }

    @Document(name = "FwaOrders")
    public static class Order extends DocumentObject {
        @Attribute(readOnly = true)
        private BigDecimal total;
        @Attribute
        private BigDecimal discount;
        @TabularSection(name = "items")
        private List<OrderLine> items = new ArrayList<>();

        public BigDecimal getTotal() {
            return total;
        }

        public BigDecimal getDiscount() {
            return discount;
        }
    }

    public static class OrderLine extends TabularSectionRow {
        @Attribute
        private BigDecimal price;
        @Attribute(readOnly = true)
        private BigDecimal amount;
    }

    private static final RoleGrants GRANTS = RoleGrants.of(AppRole.class)
            .role(AppRole.CLERK, r -> r.write(Product.class, Order.class))
            .role(AppRole.MANAGER, r -> r.write(Product.class, Order.class).fromIdp("erp-managers"))
            .role(AppRole.ADMIN, r -> r.write(Product.class, Order.class));

    private MetadataRegistry registry;
    private CatalogDescriptor productDesc;
    private DocumentDescriptor orderDesc;

    @BeforeEach
    void setUp() {
        registry = new MetadataRegistry();
        MetadataScanner scanner = new MetadataScanner(new DefaultNamingStrategy());
        productDesc = scanner.scan(Product.class);
        orderDesc = scanner.scanDocument(Order.class);
        registry.registerCatalog(productDesc);
        registry.registerDocument(orderDesc);
    }

    @Test
    void attributeReadOnlyAndPolicyRulesResolvePerSubject() {
        FieldWriteAccess access = new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(Product.class, f -> {
                    f.field(Product::getExternalId).editableBy(AppRole.MANAGER);
                    f.field(Product::getBasePrice).readOnly();
                }),
                FieldWritePolicy.of(Order.class, f -> {
                    f.field(Order::getDiscount).editableBy(AppRole.MANAGER);
                    f.field("items.price").editableBy(AppRole.MANAGER);
                })
        ), GRANTS);

        AccessSubject clerk = AccessSubject.user("clerk", Set.of("CLERK"));
        AccessSubject adminWithoutManager = AccessSubject.user("admin", Set.of("ADMIN"));
        AccessSubject manager = AccessSubject.user("mgr", Set.of("MANAGER"));
        AccessSubject idpManager = AccessSubject.user("sso", Set.of("erp-managers"));

        // @Attribute(readOnly = true) wins over policy editableBy and locks for every generic user.
        assertThat(access.lockedFields(Product.class, productDesc.attributes(), productDesc.tabularSections(), clerk))
                .containsExactlyInAnyOrder("externalId", "basePrice");
        assertThat(access.lockedFields(Product.class, productDesc.attributes(), productDesc.tabularSections(), manager))
                .containsExactlyInAnyOrder("externalId", "basePrice");

        // ADMIN does not implicitly bypass editableBy; MANAGER and its IdP alias unlock policy-gated fields.
        assertThat(access.lockedFields(Order.class, orderDesc.attributes(), orderDesc.tabularSections(), clerk))
                .containsExactlyInAnyOrder("total", "discount", "items.price", "items.amount");
        assertThat(access.lockedFields(Order.class, orderDesc.attributes(), orderDesc.tabularSections(), adminWithoutManager))
                .containsExactlyInAnyOrder("total", "discount", "items.price", "items.amount");
        assertThat(access.lockedFields(Order.class, orderDesc.attributes(), orderDesc.tabularSections(), manager))
                .containsExactlyInAnyOrder("total", "items.amount");
        assertThat(access.lockedFields(Order.class, orderDesc.attributes(), orderDesc.tabularSections(), idpManager))
                .containsExactlyInAnyOrder("total", "items.amount");

        // Trusted system subject is never locked.
        assertThat(access.lockedFields(Order.class, orderDesc.attributes(), orderDesc.tabularSections(), AccessSubject.system()))
                .isEmpty();
    }

    @Test
    void policyConstructionAndStartupValidationRejectInvalidConfigurations() {
        assertThatThrownBy(() -> FieldWritePolicy.of(Order.class, f -> f.field(Order::getDiscount).editableBy()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("at least one role");

        assertThatThrownBy(() -> FieldWritePolicy.of(Order.class, f -> {
            f.field(Order::getDiscount).readOnly();
            f.field("discount").editableBy(AppRole.MANAGER);
        }))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Duplicate field write policy");

        assertThatThrownBy(() -> new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(Order.class, f -> f.field("items.missing").readOnly())
        ), GRANTS))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unknown attribute");

        assertThatThrownBy(() -> new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(Order.class, f -> f.field(Order::getDiscount).readOnly()),
                FieldWritePolicy.of(Order.class, f -> f.field("discount").editableBy(AppRole.MANAGER))
        ), GRANTS))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Duplicate field write policy");

        assertThatThrownBy(() -> new FieldWriteAccess(registry, List.of(
                FieldWritePolicy.of(Order.class, f -> f.field(Order::getDiscount).editableBy(OtherRole.EXTERNAL))
        ), GRANTS))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Unknown role");
    }
}
