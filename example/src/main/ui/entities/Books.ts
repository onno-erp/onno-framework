import { BookOpen } from "@onno/ui/icons";
import type { EntityCustomization } from "@onno/ui";
import { BookTiles } from "../components/BookTiles";

/** Books: the default list opens on the "Shelf" tiles; the form is the default one. */
export const books = {
  icon: BookOpen,
  singular: "book",
  list: {
    columns: ["description", "author", "category", "price", "supplier"],
    sort: "description",
    groupable: ["category", "supplier"],
    aggregates: [{ avg: "price", label: "Avg price", format: { money: "USD" } }],
    filters: [
      { field: "author", label: "Author" },
      { field: "isbn", label: "ISBN", type: "startsWith" },
    ],
    custom: { component: BookTiles, label: "Shelf", defaultView: true },
  },
  fields: {
    description: { label: "Title" },
    // Once filed, a book is re-filed rather than left uncategorized.
    category: { clearButton: false },
    supplier: { refSecondary: ["email", "phone"] },
    price: { format: { money: "USD" } },
    coverUrl: { label: "Cover", input: "image", hint: "Upload a cover image." },
  },
  // Under the title in every book picker, such as an order's lines.
  reference: { secondary: ["author", "price"] },
  // The same join rows from the other side: who offers this book, and at what price.
  relations: {
    offers: { entity: "Supplier Offers", via: "book", columns: ["supplier", "purchasePrice"], label: "Offered by" },
  },
} satisfies EntityCustomization<"Books">;
