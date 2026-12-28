import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  ContextMenu, ContextMenuButton, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuSub, ContextMenuTrigger, DropdownMenu,
} from "../src/components/ui/context-menu";

afterEach(cleanup);
const item = (name: string) => screen.getByRole("menuitem", { name });

function Row({ onOpen = () => {}, onDelete = () => {} }) {
  return <ContextMenu>
    <ContextMenuTrigger data-testid="row">
      <button>Row</button>
      <ContextMenuButton><button aria-label="Options" /></ContextMenuButton>
    </ContextMenuTrigger>
    <ContextMenuContent>
      <ContextMenuItem onSelect={onOpen}>Open</ContextMenuItem>
      <ContextMenuItem disabled>Copy</ContextMenuItem>
      <ContextMenuSub label="Move"><ContextMenuItem>Later</ContextMenuItem><ContextMenuItem>VIP</ContextMenuItem></ContextMenuSub>
      <ContextMenuItem onSelect={onDelete}>Delete</ContextMenuItem>
    </ContextMenuContent>
  </ContextMenu>;
}

it("opens the same menu from a right-click and from its button, and a choice closes it", () => {
  const open = vi.fn();
  render(<Row onOpen={open} />);
  fireEvent.contextMenu(screen.getByText("Row"));
  fireEvent.click(item("Open"));
  expect(open).toHaveBeenCalledOnce();
  expect(screen.queryByRole("menu")).toBeNull();
  const button = screen.getByRole("button", { name: "Options" });
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(item("Delete")).toBeInTheDocument();
  fireEvent.click(button);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("moves with the arrow keys, Home, End and a first letter, past disabled rows, and gives focus back", () => {
  render(<Row />);
  const row = screen.getByText("Row");
  row.focus();
  fireEvent.keyDown(row, { key: "F10", shiftKey: true });
  expect(item("Open")).toHaveFocus();
  fireEvent.keyDown(item("Open"), { key: "ArrowDown" });
  expect(item("Move")).toHaveFocus();
  fireEvent.keyDown(item("Move"), { key: "End" });
  expect(item("Delete")).toHaveFocus();
  fireEvent.keyDown(item("Delete"), { key: "ArrowDown" });
  expect(item("Open")).toHaveFocus();
  const behind = vi.fn();
  window.addEventListener("keydown", behind);
  fireEvent.keyDown(item("Open"), { key: "d" });
  window.removeEventListener("keydown", behind);
  expect(item("Delete")).toHaveFocus();
  expect(behind).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(row).toHaveFocus();
});

it("marks no row when opened with the pointer, and the first arrow goes to the first row", () => {
  render(<Row />);
  fireEvent.contextMenu(screen.getByText("Row"));
  const menu = screen.getByRole("menu");
  expect(menu).toHaveFocus();
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(item("Open")).toHaveFocus();
});

it("goes into a submenu with the right arrow and back with the left", () => {
  render(<Row />);
  fireEvent.contextMenu(screen.getByText("Row"));
  item("Move").focus();
  fireEvent.keyDown(item("Move"), { key: "ArrowRight" });
  expect(item("Later")).toHaveFocus();
  fireEvent.keyDown(item("Later"), { key: "ArrowDown" });
  expect(item("VIP")).toHaveFocus();
  fireEvent.keyDown(item("VIP"), { key: "ArrowLeft" });
  expect(item("Move")).toHaveFocus();
  expect(screen.queryByRole("menuitem", { name: "Later" })).toBeNull();
});

it("unfolds a submenu under its row where neither side has room", () => {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { value: 180, configurable: true });
  render(<Row />);
  fireEvent.contextMenu(screen.getByText("Row"));
  fireEvent.click(item("Move"), { detail: 1 });
  expect(screen.getAllByRole("menu")).toHaveLength(1);
  expect(within(screen.getByRole("group")).getByRole("menuitem", { name: "Later" })).toBeInTheDocument();
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
});

it("leaves the browser its own menu where the trigger says so", () => {
  render(<ContextMenu><ContextMenuTrigger native={event => (event.target as HTMLElement).tagName === "A"}><a href="#x">Link</a><p>Text</p></ContextMenuTrigger>
    <ContextMenuContent><ContextMenuItem>Copy</ContextMenuItem></ContextMenuContent></ContextMenu>);
  expect(fireEvent.contextMenu(screen.getByText("Link"))).toBe(true);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(fireEvent.contextMenu(screen.getByText("Text"))).toBe(false);
  expect(screen.getByRole("menu")).toBeInTheDocument();
});

it("hangs from a button as a dropdown: toggles stay open, choices close it", async () => {
  const toggle = vi.fn(), pick = vi.fn();
  render(<DropdownMenu label="Tags" trigger={<button>Tags</button>}>
    <ContextMenuCheckboxItem checked onSelect={toggle}>VIP</ContextMenuCheckboxItem>
    <ContextMenuItem onSelect={pick}>Manage</ContextMenuItem>
  </DropdownMenu>);
  const trigger = screen.getByRole("button", { name: "Tags" });
  expect(trigger).toHaveAttribute("aria-haspopup", "menu");
  fireEvent.click(trigger);
  const vip = await screen.findByRole("menuitemcheckbox", { name: "VIP" });
  expect(vip).toHaveAttribute("aria-checked", "true");
  await waitFor(() => expect(vip).toHaveFocus());
  fireEvent.click(vip);
  expect(toggle).toHaveBeenCalledOnce();
  expect(screen.getByRole("menu", { name: "Tags" })).toBeInTheDocument();
  fireEvent.click(item("Manage"));
  expect(pick).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});
