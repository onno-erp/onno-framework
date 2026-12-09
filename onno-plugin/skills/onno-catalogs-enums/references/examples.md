# Catalogs And Enums Examples

## Table Of Contents

- Catalog With References
- Hierarchical Catalog
- Enumeration With Labels And Colors
- Secret Attributes
- Repository And Soft Delete
- Catalog Or Enum

## Catalog With References

```java
package com.acme.sales.domain;

import jakarta.validation.constraints.NotBlank;
import lombok.Getter;
import lombok.Setter;
import su.onno.annotations.Attribute;
import su.onno.annotations.Catalog;
import su.onno.model.CatalogObject;
import su.onno.types.Ref;

import java.math.BigDecimal;

@Catalog(name = "Products", title = "Products", codePrefix = "P-", context = "Catalog")
@Getter
@Setter
public class Product extends CatalogObject {

    @Attribute(displayName = "Name", length = 200) @NotBlank
    private String name;

    @Attribute(displayName = "Group")
    private Ref<ProductGroup> group;

    @Attribute(displayName = "Default supplier")
    private Ref<Supplier> supplier;

    @Attribute(displayName = "Unit price", precision = 15, scale = 2)
    private BigDecimal price = BigDecimal.ZERO;

    @Attribute(displayName = "Image URL", length = 500)
    private String imageUrl;
}
```

Notes:

- `code`, `description`, `id`, `deletionMark`, and `isNew` come from `CatalogObject`.
- If users search by a human name, decide whether to use inherited `description`, a custom `name`,
  or both. Keep list/form labels explicit in the UI customization (`fields: { description: { label: "Name" } }`).
- `Ref<ProductGroup>` stores only the target UUID. Resolve it with `RefResolver` only when you need
  the full target object in Java logic.
- Who may see or change it lives in the app's one `RoleGrants` bean, not on the class:
  `.role(AppRole.SALES, r -> r.read(Product.class, ProductGroup.class))`,
  `.role(AppRole.ADMIN, r -> r.write(Product.class, ProductGroup.class, ApiAccount.class))`.

## Hierarchical Catalog

Use hierarchy when users organize a list into folders or parent-child trees.

```java
@Catalog(name = "ProductGroups", title = "Product groups", hierarchical = true,
        codePrefix = "G-", context = "Catalog")
@Getter
@Setter
public class ProductGroup extends HierarchicalCatalogObject<ProductGroup> {
}
```

`HierarchicalCatalogObject<ProductGroup>` provides `boolean folder` and `Ref<ProductGroup> parent`.
Set a parent with `group.setParent(Ref.of(ProductGroup.class, parentId))`, or `null` for a root.
The hierarchy flag and this base must be used together. The logical names `parent` and `folder`,
and hierarchy system column names (`_parent`, `_is_folder`, `_parent_restricted`,
`_has_child_folders`), are reserved for attributes and tabular sections (including explicit
aliases) on all catalogs; hierarchical catalogs also reserve `parentRestricted` and
`hasChildFolders`, while flat catalogs can use those two as ordinary business fields.
Flat catalogs extend `CatalogObject`
and have no folder/parent columns. Existing parent UUID values need no conversion; legacy flat
columns are retained by safe schema reconciliation until destructive changes are explicitly allowed.

## Enumeration With Labels And Colors

```java
package com.acme.sales.domain;

import su.onno.annotations.EnumLabel;
import su.onno.annotations.Enumeration;

@Enumeration(name = "OrderStatuses", title = "Order status")
public enum OrderStatus {
    @EnumLabel(value = "Draft", color = "#6B7280")
    DRAFT,

    @EnumLabel(value = "Confirmed", color = "#2563EB")
    CONFIRMED,

    @EnumLabel(value = "Shipped", color = "#7C3AED")
    SHIPPED,

    @EnumLabel(value = "Completed", color = "#059669")
    COMPLETED,

    @EnumLabel(value = "Cancelled", color = "#DC2626")
    CANCELLED
}
```

Keep the enum's fully qualified class name and constant names stable. Stored UUIDs and import/filter
mappings depend on both. Change labels freely; moving/renaming the class or constants requires a
migration plan.

## Secret Attributes

```java
@Catalog(name = "ApiAccounts", title = "API accounts", codePrefix = "API-")
@Getter
@Setter
public class ApiAccount extends CatalogObject {

    @Attribute(displayName = "Provider") @NotNull
    private String provider;

    @Attribute(displayName = "API key", secret = true, length = 2000)
    private String apiKey;
}
```

Secret attributes are encrypted at rest when `onno.security.secret-key` is configured and read back
through APIs as `__SECRET_SET__`. Do not use a secret field when business logic needs to compare or
filter by the raw value.

## Repository And Soft Delete

```java
package com.acme.sales.repositories;

import com.acme.sales.domain.Product;
import org.springframework.stereotype.Repository;
import su.onno.repository.CatalogRepository;

import java.util.Optional;

@Repository
public interface ProductRepository extends CatalogRepository<Product> {
    Optional<Product> findByNameAndDeletionMarkFalse(String name);
}
```

`findActiveById` is already inherited. Business logic should use active finders. The inherited
`findAll()`, `findById()`, and `findByCode()` can return deletion-marked rows because restore/admin
and reference resolution need tombstones. Custom derived finders must name a field that actually
exists and include `DeletionMarkFalse` unless annotated `@IncludesDeleted` deliberately.

## Verification

After authenticated login, verify hierarchy with `GET /api/catalogs/ProductGroups/tree`, collection
reads with `GET /api/list/catalogs/ProductGroups?limit=50` and
`GET /api/list/catalogs/Products?limit=50`, and individual records with
`GET /api/catalogs/Products/{id}`. Product reads expose the raw `group` UUID plus display/ref
companions. MCP `describe_metadata(kind="all")` exposes hierarchy, ref targets, and stable enum
UUIDs; enum labels/colors are visible through form metadata and entity row sidecars.

## Catalog Or Enum

Use `@Catalog` for warehouses, customers, suppliers, employees, vehicles, cost centers, and products:
users add, merge, deactivate, and edit these records.

Use `@Enumeration` for statuses, payment methods, priority, order source, shipment type, or any
closed set where code branches on constants.

If the set starts closed but the business says "admins may add more next quarter", model it as a
catalog now. Turning an enum into a catalog later is a data migration.
