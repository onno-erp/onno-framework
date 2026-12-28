import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { FacetSheet } from "@/components/ui/facet-sheet";
import { stubScreenWidth } from "./viewport-fixtures";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("moves the focus into a phone's sheet", async () => {
  stubScreenWidth(390);
  render(<FacetSheet label="Sort" onClose={() => {}}><button>Name</button></FacetSheet>);
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Sort" })).toHaveFocus());
});

it("leaves the focus with a field that asked for it", async () => {
  stubScreenWidth(390);
  render(<FacetSheet label="Name" onClose={() => {}}><input autoFocus aria-label="Contains" /></FacetSheet>);
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus());
});
