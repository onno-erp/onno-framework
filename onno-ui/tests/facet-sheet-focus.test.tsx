import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

it.each([["its content", false], ["a field that asked for it", true]])("gives the focus back to the opener from %s", async (_, field) => {
  stubScreenWidth(390);
  function Example() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Filter</button>
      <FacetSheet label="Name" open={open} onClose={() => setOpen(false)}>{field ? <input autoFocus aria-label="Contains" /> : "Options"}</FacetSheet></>;
  }
  render(<Example />);
  const opener = screen.getByRole("button", { name: "Filter" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(opener).toHaveFocus());
});
