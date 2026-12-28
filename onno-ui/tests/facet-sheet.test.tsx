import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { FacetSheet, SheetDoneButton } from "@/components/ui/facet-sheet";
import { stubScreenWidth } from "./viewport-fixtures";

// Keep the drawer visible in both states to inspect the lifecycle handed to Vaul.
// Vaul owns CSS presence and swipe motion; the framework must not unmount its root.
vi.mock("vaul", () => ({ Drawer: {
  Root: ({ open, children }: any) => <div data-testid="drawer" data-state={open ? "open" : "closed"}>{children}</div>,
  Portal: ({ children }: any) => <>{children}</>,
  Overlay: () => null,
  Content: ({ children }: any) => <div>{children}</div>,
  Handle: () => null,
  Title: ({ children }: any) => <span>{children}</span>,
} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps the drawer mounted for Done, close, and Escape, and can reopen", () => {
  stubScreenWidth(390);
  function Example() {
    const [open, setOpen] = useState(true);
    return <>
      <button onClick={() => setOpen(true)}>Open</button>
      <FacetSheet open={open} label="Status" onClose={() => setOpen(false)}
        footer={<SheetDoneButton onClick={() => setOpen(false)}>Done</SheetDoneButton>}>
        Options
      </FacetSheet>
    </>;
  }
  render(<Example />);
  const drawer = screen.getByTestId("drawer");
  for (const dismiss of [
    () => fireEvent.click(screen.getByText("Done")),
    () => fireEvent.click(screen.getByRole("button", { name: "Close" })),
    () => fireEvent.keyDown(document, { key: "Escape" }),
  ]) {
    expect(drawer).toHaveAttribute("data-state", "open");
    dismiss();
    expect(screen.getByTestId("drawer")).toBe(drawer);
    expect(drawer).toHaveAttribute("data-state", "closed");
    fireEvent.click(screen.getByText("Open"));
  }
});

it("puts the tablet modal in the document body, out of the page's stacking context", () => {
  stubScreenWidth(800);
  const { container } = render(<FacetSheet label="Status" onClose={() => {}}>Options</FacetSheet>);
  const dialog = screen.getByRole("dialog");
  expect(container.contains(dialog)).toBe(false);
  expect(dialog.parentElement).toBe(document.body);
});

it("moves the focus into the tablet modal, keeps it there and gives it back", async () => {
  stubScreenWidth(800);
  function Example() {
    const [open, setOpen] = useState(false);
    return <>
      <button onClick={() => setOpen(true)}>Group by</button>
      <button>After</button>
      <FacetSheet open={open} label="Group by" onClose={() => setOpen(false)}><button>Status</button></FacetSheet>
    </>;
  }
  render(<Example />);
  const trigger = screen.getByRole("button", { name: "Group by" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Group by" });
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  screen.getByText("After").focus();
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  const last = screen.getByRole("button", { name: "Status" });
  last.focus();
  fireEvent.keyDown(last, { key: "Tab" });
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  expect(last).not.toHaveFocus();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("gives the focus back when the tablet modal's own input took it on opening", async () => {
  stubScreenWidth(800);
  function Example() {
    const [open, setOpen] = useState(false);
    return <>
      <button onClick={() => setOpen(true)}>Note</button>
      {open ? <FacetSheet label="Filter" onClose={() => setOpen(false)}><input autoFocus aria-label="Contains" /></FacetSheet> : null}
    </>;
  }
  render(<Example />);
  const trigger = screen.getByRole("button", { name: "Note" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByLabelText("Contains")).toHaveFocus();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(trigger).toHaveFocus());
});
