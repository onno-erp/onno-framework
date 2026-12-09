package su.onno.metadata;

import su.onno.annotations.Attribute;
import su.onno.annotations.Catalog;
import su.onno.annotations.TabularSection;
import su.onno.fixtures.NotACatalog;
import su.onno.fixtures.TestLabeledStatus;
import su.onno.fixtures.TestProduct;
import su.onno.fixtures.TestTitledDocument;
import su.onno.model.CatalogObject;
import su.onno.model.HierarchicalCatalogObject;
import su.onno.model.TabularSectionRow;

import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.*;

class MetadataScannerTest {

    @su.onno.annotations.Catalog(name = "Unsafe;DROP TABLE catalog_test_products")
    static class UnsafeCatalogName extends su.onno.model.CatalogObject {
    }

    @su.onno.annotations.Catalog(name = "UnsafeAttributeCatalog")
    static class UnsafeAttributeName extends su.onno.model.CatalogObject {
        @SuppressWarnings("unused") // Read by MetadataScanner through reflection.
        @su.onno.annotations.Attribute(name = "unsafe-column")
        private String value;
    }

    @su.onno.annotations.Catalog(name = "FlatWithParent")
    static class FlatWithParent extends su.onno.model.CatalogObject {
        @su.onno.annotations.Attribute private String parent;
    }

    @su.onno.annotations.Catalog(name = "FlatWithFolder")
    static class FlatWithFolder extends su.onno.model.CatalogObject {
        @su.onno.annotations.Attribute(name = "business_folder") private String folder;
    }

    @su.onno.annotations.Catalog(name = "FlatWithHierarchyColumn")
    static class FlatWithHierarchyColumn extends su.onno.model.CatalogObject {
        @su.onno.annotations.Attribute(name = "_parent") private String relation;
    }

    @Catalog(name = "FlatWithParentColumnAlias")
    static class FlatWithParentColumnAlias extends CatalogObject {
        @Attribute(name = "parent") private String groupKey;
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(classes = {
            FlatWithParent.class, FlatWithFolder.class, FlatWithHierarchyColumn.class,
            FlatWithParentColumnAlias.class})
    void flatCatalogsRejectReservedHierarchyAttributeNames(Class<?> type) {
        assertThatThrownBy(() -> scanner.scan(type)).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("reserved").hasMessageContaining(type.getName());
    }

    @Catalog(name = "TreeWithParent", hierarchical = true)
    static class TreeWithParent extends HierarchicalCatalogObject<TreeWithParent> {
        @Attribute private String parent;
    }

    @Catalog(name = "TreeWithFolderColumn", hierarchical = true)
    static class TreeWithFolderColumn extends HierarchicalCatalogObject<TreeWithFolderColumn> {
        @Attribute(name = "_is_folder") private String classification;
    }

    @Catalog(name = "TreeWithFolderColumnAlias", hierarchical = true)
    static class TreeWithFolderColumnAlias extends HierarchicalCatalogObject<TreeWithFolderColumnAlias> {
        @Attribute(name = "folder") private String directory;
    }

    @Catalog(name = "TreeWithRestrictedMarker", hierarchical = true)
    static class TreeWithRestrictedMarker extends HierarchicalCatalogObject<TreeWithRestrictedMarker> {
        @Attribute private String parentRestricted;
    }

    @Catalog(name = "TreeWithChildFolderMarker", hierarchical = true)
    static class TreeWithChildFolderMarker extends HierarchicalCatalogObject<TreeWithChildFolderMarker> {
        @Attribute private boolean hasChildFolders;
    }

    @Catalog(name = "FlatWithHierarchyMarkers")
    static class FlatWithHierarchyMarkers extends CatalogObject {
        @Attribute private String parentRestricted;
        @Attribute private boolean hasChildFolders;
    }

    static class Line extends TabularSectionRow { }

    @Catalog(name = "FlatWithFolderSection")
    static class FlatWithFolderSection extends CatalogObject {
        @TabularSection private List<Line> folder;
    }

    @Catalog(name = "FlatWithParentSectionAlias")
    static class FlatWithParentSectionAlias extends CatalogObject {
        @TabularSection(name = "parent") private List<Line> lines;
    }

    @Catalog(name = "TreeWithFolderMarkerSection", hierarchical = true)
    static class TreeWithFolderMarkerSection extends HierarchicalCatalogObject<TreeWithFolderMarkerSection> {
        @TabularSection(name = "hasChildFolders") private List<Line> lines;
    }

    @Catalog(name = "FlatWithSystemColumnSectionAlias")
    static class FlatWithSystemColumnSectionAlias extends CatalogObject {
        @TabularSection(name = "_parent") private List<Line> lines;
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(classes = {
            TreeWithParent.class, TreeWithFolderColumn.class, TreeWithFolderColumnAlias.class,
            TreeWithRestrictedMarker.class, TreeWithChildFolderMarker.class,
            FlatWithFolderSection.class, FlatWithParentSectionAlias.class,
            TreeWithFolderMarkerSection.class, FlatWithSystemColumnSectionAlias.class})
    void rejectsHierarchyCollisionsInAttributesAndTabularSections(Class<?> type) {
        assertThatThrownBy(() -> scanner.scan(type)).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("reserved").hasMessageContaining(type.getName());
    }

    @Test
    void flatCatalogsCanUseHierarchyReadMarkerNamesAsBusinessAttributes() {
        assertThat(scanner.scan(FlatWithHierarchyMarkers.class).attributes())
                .extracting(AttributeDescriptor::fieldName).containsExactlyInAnyOrder("parentRestricted", "hasChildFolders");
    }

    private MetadataScanner scanner;

    @BeforeEach
    void setUp() {
        scanner = new MetadataScanner(new DefaultNamingStrategy());
    }

    @Test
    void scan_validCatalog_returnsCorrectDescriptor() {
        CatalogDescriptor descriptor = scanner.scan(TestProduct.class);

        assertThat(descriptor.logicalName()).isEqualTo("TestProducts");
        assertThat(descriptor.tableName()).isEqualTo("catalog_test_products");
        assertThat(descriptor.codeLength()).isEqualTo(9);
        assertThat(descriptor.javaClass()).isEqualTo(TestProduct.class);
    }

    @Test
    void scan_noTitle_displayTitleFallsBackToName() {
        CatalogDescriptor descriptor = scanner.scan(TestProduct.class);

        assertThat(descriptor.displayTitle()).isEqualTo("TestProducts");
    }

    @Test
    void scanDocument_explicitTitle_keepsNameAndTitleDistinct() {
        DocumentDescriptor descriptor = scanner.scanDocument(TestTitledDocument.class);

        // name stays the URL-safe key; title carries the localized display label.
        assertThat(descriptor.logicalName()).isEqualTo("SupplierOrders");
        assertThat(descriptor.displayTitle()).isEqualTo("Заказы поставщикам");
        assertThat(descriptor.tableName()).isEqualTo("document_supplier_orders");
    }

    @Test
    void scan_validCatalog_findsAllAttributes() {
        CatalogDescriptor descriptor = scanner.scan(TestProduct.class);

        assertThat(descriptor.attributes()).hasSize(3);

        AttributeDescriptor fullName = descriptor.attributes().stream()
                .filter(a -> a.fieldName().equals("fullName"))
                .findFirst().orElseThrow();
        assertThat(fullName.columnName()).isEqualTo("full_name");
        assertThat(fullName.length()).isEqualTo(100);
        assertThat(fullName.isRef()).isFalse();

        AttributeDescriptor unitPrice = descriptor.attributes().stream()
                .filter(a -> a.fieldName().equals("unitPrice"))
                .findFirst().orElseThrow();
        assertThat(unitPrice.columnName()).isEqualTo("unit_price");
        assertThat(unitPrice.precision()).isEqualTo(15);
        assertThat(unitPrice.scale()).isEqualTo(2);
    }

    @Test
    void scan_classWithoutAnnotation_throws() {
        assertThatThrownBy(() -> scanner.scan(String.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not annotated with @Catalog");
    }

    @Test
    void scan_annotatedClassNotExtendingCatalogObject_throws() {
        assertThatThrownBy(() -> scanner.scan(NotACatalog.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("must extend CatalogObject");
    }

    @Test
    void scan_catalogWithTabularSection_findsOwnedLines() {
        var descriptor = scanner.scan(su.onno.fixtures.TestCatalogWithTabularSection.class);
        assertThat(descriptor.tabularSections()).hasSize(1);
        var section = descriptor.tabularSections().getFirst();
        assertThat(section.name()).isEqualTo("lines");
        assertThat(section.tableName()).isEqualTo("catalog_test_catalog_with_lines_lines");
        assertThat(section.rowClass()).isEqualTo(su.onno.fixtures.TestCatalogWithTabularSection.CatalogLine.class);
    }

    @Test
    void scan_rejectsUnsafeTableIdentifierFromAnnotation() {
        assertThatThrownBy(() -> scanner.scan(UnsafeCatalogName.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unsafe SQL identifier")
                .hasMessageContaining("catalog_unsafe;");
    }

    @Test
    void scan_rejectsUnsafeColumnIdentifierFromAnnotation() {
        assertThatThrownBy(() -> scanner.scan(UnsafeAttributeName.class))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unsafe SQL identifier")
                .hasMessageContaining("unsafe-column");
    }

    @su.onno.annotations.Catalog(name = "ConflictEnumNameCatalog")
    static class ConflictEnumNameCatalog extends su.onno.model.CatalogObject {
        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute
        private TestLabeledStatus status;

        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute
        private String statusName;
    }

    @su.onno.annotations.Catalog(name = "ConflictCustomColumnCatalog")
    static class ConflictCustomColumnCatalog extends su.onno.model.CatalogObject {
        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute(name = "st")
        private TestLabeledStatus status;

        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute(name = "other_col")
        private String statusName;
    }

    @su.onno.annotations.Document(name = "ConflictEnumDisplayDocument")
    static class ConflictEnumDisplayDocument extends su.onno.model.DocumentObject {
        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute
        private TestLabeledStatus status;

        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute
        private String statusDisplay;
    }

    @Test
    void scan_rejectsAttributeCollidingWithEnumNameSidecar() {
        assertThatThrownBy(() -> scanner.scan(ConflictEnumNameCatalog.class))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("statusName")
                .hasMessageContaining("status");
    }

    @Test
    void scan_rejectsAttributeCollidingWithLogicalSidecarEvenWithCustomColumnName() {
        assertThatThrownBy(() -> scanner.scan(ConflictCustomColumnCatalog.class))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("statusName")
                .hasMessageContaining("status");
    }

    @su.onno.annotations.Document(name = "ConflictEnumTabularSectionDocument")
    static class ConflictEnumTabularSectionDocument extends su.onno.model.DocumentObject {
        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute
        private TestLabeledStatus status;

        @SuppressWarnings("unused")
        @su.onno.annotations.TabularSection(name = "statusName")
        private java.util.List<DummyRow> statusName = new java.util.ArrayList<>();
    }

    static class DummyRow extends su.onno.model.TabularSectionRow {
        @SuppressWarnings("unused")
        @su.onno.annotations.Attribute
        private String note;
    }

    @Test
    void scanDocument_rejectsTabularSectionCollidingWithEnumSidecar() {
        assertThatThrownBy(() -> scanner.scanDocument(ConflictEnumTabularSectionDocument.class))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("statusName")
                .hasMessageContaining("status");
    }

    @Test
    void scanDocument_rejectsAttributeCollidingWithEnumDisplaySidecar() {
        assertThatThrownBy(() -> scanner.scanDocument(ConflictEnumDisplayDocument.class))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("statusDisplay")
                .hasMessageContaining("status");
    }
}
