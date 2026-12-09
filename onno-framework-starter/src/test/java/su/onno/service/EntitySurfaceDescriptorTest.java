package su.onno.service;

import org.junit.jupiter.api.Test;
import su.onno.metadata.AttributeDescriptor;
import su.onno.metadata.CatalogDescriptor;
import su.onno.metadata.DefaultNamingStrategy;
import su.onno.metadata.MetadataScanner;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EntitySurfaceDescriptorTest {

    private final MetadataScanner scanner = new MetadataScanner(new DefaultNamingStrategy());

    @Test
    void hierarchyColumnsAreOnlyExposedOnHierarchicalCatalogs() {
        var flat = EntitySurfaceDescriptor.catalog(scanner.scan(EntityJsonRepresentationTest.Customer.class));
        assertThatThrownBy(() -> flat.whereSchema().resolve("folder")).isInstanceOf(ServiceException.class);
        assertThatThrownBy(() -> flat.whereSchema().resolve("parent")).isInstanceOf(ServiceException.class);
        assertThat(flat.whereSchema().columns()).doesNotContainKeys("_is_folder", "_parent");
        assertThat(flat.widgetSystemColumns()).doesNotContain("_is_folder");
        assertThat(flat.filterableColumns()).doesNotContain("_is_folder");

        var tree = EntitySurfaceDescriptor.catalog(scanner.scan(CatalogHierarchyWriteTest.Node.class));
        assertThat(tree.storageColumn("folder")).isEqualTo("_is_folder");
        assertThat(tree.storageColumn("parent")).isEqualTo("_parent");
        assertThat(tree.whereSchema().columns()).containsKey("_is_folder");
        assertThat(tree.widgetSystemColumns()).contains("_is_folder");
        assertThat(tree.filterableColumns()).contains("_is_folder");
    }

    @Test
    void catalogQueryFieldsAcceptLogicalAndStorageNames() {
        EntitySurfaceDescriptor surface = EntitySurfaceDescriptor.catalog(
                scanner.scan(EntityJsonRepresentationTest.Customer.class));

        assertThat(surface.storageColumn("description")).isEqualTo("_description");
        assertThat(surface.storageColumn("_description")).isEqualTo("_description");
        assertThat(surface.storageColumn("taxId")).isEqualTo("tax_id");
        assertThat(surface.storageColumn("tax_id")).isEqualTo("tax_id");
        assertThat(ListSort.parse("taxId", false, surface::storageColumn, surface.sortableColumns(),
                surface.defaultSortColumn(), surface.defaultDescending()))
                .containsExactly(new ListSort.Term("tax_id", false));
    }

    @Test
    void documentQueryFieldsAcceptLogicalAndStorageNames() {
        EntitySurfaceDescriptor surface = EntitySurfaceDescriptor.document(
                scanner.scanDocument(EntityJsonRepresentationTest.Order.class));

        assertThat(surface.storageColumn("date")).isEqualTo("_date");
        assertThat(surface.storageColumn("_date")).isEqualTo("_date");
        assertThat(surface.storageColumn("customer")).isEqualTo("customer_id");
        assertThat(surface.storageColumn("customer_id")).isEqualTo("customer_id");
        assertThat(ListSort.parse("date", false, surface::storageColumn, surface.sortableColumns(),
                surface.defaultSortColumn(), surface.defaultDescending()))
                .containsExactly(new ListSort.Term("_date", false));
    }

    @Test
    void secretAttributesAreExcludedFromQueryAllowlists() {
        AttributeDescriptor publicName = attribute("public_name", false);
        AttributeDescriptor apiKey = attribute("api_key", true);
        CatalogDescriptor catalog = new CatalogDescriptor(
                "Accounts", "Accounts", "accounts", Object.class,
                9, false, true, "", "", List.of(publicName, apiKey));

        EntitySurfaceDescriptor surface = EntitySurfaceDescriptor.catalog(catalog);

        assertThat(surface.columnNames()).contains("public_name").doesNotContain("api_key");
        assertThat(surface.filterableColumns()).doesNotContain("api_key");
        assertThat(surface.sortableColumns()).doesNotContain("api_key");
        assertThat(ListSort.parse("api_key", false, surface::storageColumn, surface.sortableColumns(),
                surface.defaultSortColumn(), surface.defaultDescending()))
                .containsExactly(new ListSort.Term("_description", false));
    }

    @Test
    void keysetSortTrustsTheColumnNullabilityNotTheValidationRule() {
        // Required by a Jakarta annotation only: the column stays nullable and may hold old NULLs.
        AttributeDescriptor validatedOnly = new AttributeDescriptor(
                "title", "title", "title", String.class, 255, true, false, null, List.of(),
                0, 0, AttributeDescriptor.Constraints.NONE, false, List.of(), false, false);
        // @Attribute(required = true): a NOT NULL column.
        AttributeDescriptor notNullColumn = new AttributeDescriptor(
                "code_value", "code_value", "code_value", String.class,
                255, true, false, "", 0, 0, AttributeDescriptor.Constraints.NONE, false);
        CatalogDescriptor catalog = new CatalogDescriptor(
                "Accounts", "Accounts", "accounts", Object.class,
                9, false, true, "", "", List.of(validatedOnly, notNullColumn));

        EntitySurfaceDescriptor surface = EntitySurfaceDescriptor.catalog(catalog);

        assertThat(surface.isNonNullableSort("title")).isFalse();
        assertThat(surface.isNonNullableSort("code_value")).isTrue();
    }

    private static AttributeDescriptor attribute(String name, boolean secret) {
        return new AttributeDescriptor(
                name, name, name, String.class,
                255, false, false, "",
                15, 2, AttributeDescriptor.Constraints.NONE, secret);
    }
}
