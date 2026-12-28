import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FilterChips, FilterMenu, type FilterMenuItem } from "@/components/lists/filter-menu";

vi.mock("@/lib/viewport", async (original) => ({ ...(await original<object>()), useViewport: () => "desktop" }));

function Harness({ onStage = () => {} }: { onStage?: (value: string[]) => void }) {
  const [unread, setUnread] = useState<string[]>([]);
  const [stage, setStage] = useState<string[]>([]);
  const [owner, setOwner] = useState<string[]>([]);
  const [city, setCity] = useState("");
  const items: FilterMenuItem[] = [
    { key: "stage", label: "Stage", multi: true, options: [{ value: "new", label: "New" }, { value: "won", label: "Won" }, { value: "lost", label: "Lost" }], selected: stage, onChange: (next) => { setStage(next); onStage(next); } },
    { key: "unread", label: "Unread", options: [{ value: "yes", label: "Yes" }], selected: unread, onChange: setUnread },
    { key: "owner", label: "Owner", options: [{ value: "a", label: "Ada" }, { value: "b", label: "Ben" }], selected: owner, onChange: setOwner },
    { key: "city", label: "City", type: "text", value: city, onChange: setCity },
  ];
  return <><input aria-label="Search" /><FilterMenu items={items} /><FilterChips items={items} /></>;
}

const search = () => screen.queryByRole("textbox", { name: "Add filter…" });
const openMenu = () => { fireEvent.click(screen.getAllByRole("button", { name: "Add filter" })[0], { detail: 1 }); return search()!; };
const row = (name: string) => screen.getByRole("menuitem", { name });
const box = (name: string) => screen.getByRole("menuitemcheckbox", { name });
const chips = () => [...document.querySelectorAll<HTMLElement>("[data-filter-chip]")].map((chip) => chip.dataset.filterChip);
const chip = (key: string) => document.querySelector<HTMLElement>(`[data-filter-chip="${key}"]`);

describe("FilterMenu", () => {
  afterEach(cleanup);

  it("ticks a filter with one choice in the menu, listed before the ones that open", () => {
    render(<Harness />);
    openMenu();
    expect([...screen.getByRole("menu").querySelectorAll('[role^="menuitem"]')].map((option) => option.textContent)).toEqual(["Unread", "Stage", "Owner", "City"]);
    fireEvent.click(box("Unread"));
    expect(box("Unread")).toHaveAttribute("aria-checked", "true");
    expect(chip("unread")).toHaveTextContent(/^Unread$/);
    fireEvent.click(within(chip("unread")!).getByRole("button", { name: "Remove filter Unread" }));
    expect(document.querySelector("[data-expand-surface=y]")).toHaveAttribute("data-state", "closed");
  });

  it("sets several choices and several filters without closing; a new chip goes after the others", () => {
    const onStage = vi.fn();
    render(<Harness onStage={onStage} />);
    openMenu();
    fireEvent.click(row("Owner"), { detail: 1 });
    fireEvent.click(box("Ben"));
    fireEvent.click(row("Stage"), { detail: 1 });
    expect(screen.queryByRole("menuitemcheckbox", { name: "Ben" })).toBeNull();
    fireEvent.click(box("New"));
    expect(chip("stage")).toHaveTextContent("StageisNew");
    fireEvent.click(box("Won"));
    expect(onStage).toHaveBeenLastCalledWith(["new", "won"]);
    expect(chip("stage")).toHaveTextContent("Stageis any ofNew, Won");
    expect(chips()).toEqual(["owner", "stage"]);
    expect(search()).toBeInTheDocument();
  });

  it("keeps a `list` filter a submenu when one choice is left", () => {
    render(<FilterMenu items={[{ key: "account", label: "Account", list: true, multi: true, options: [{ value: "a", label: "Studio" }], selected: [], onChange: () => {} }]} />);
    openMenu();
    expect(screen.queryByRole("menuitemcheckbox")).toBeNull();
    fireEvent.click(row("Account"), { detail: 1 });
    expect(box("Studio")).toBeInTheDocument();
  });

  it("opens a submenu the moment the pointer is on its row, and closes the one before", () => {
    render(<Harness />);
    openMenu();
    fireEvent.mouseEnter(row("Stage").parentElement!);
    expect(box("New")).toBeInTheDocument();
    fireEvent.mouseEnter(row("Owner").parentElement!);
    expect(box("Ada")).toBeInTheDocument();
    expect(screen.queryByRole("menuitemcheckbox", { name: "New" })).toBeNull();
  });

  it("finds a choice from the first field, and Enter takes it", async () => {
    render(<Harness />);
    const field = openMenu();
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.change(field, { target: { value: "ben" } });
    expect(screen.getAllByRole("menuitemcheckbox")).toHaveLength(1);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(chip("owner")).toHaveTextContent("OwnerisBen");
  });

  it("works from the keyboard: arrows, into a filter, back, and on typing to the field", async () => {
    render(<Harness />);
    const field = openMenu();
    await waitFor(() => expect(field).toHaveFocus());
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(box("Unread")).toHaveFocus();
    fireEvent.keyDown(box("Unread"), { key: "ArrowDown" });
    fireEvent.keyDown(row("Stage"), { key: "ArrowRight" });
    expect(box("New")).toHaveFocus();
    fireEvent.keyDown(box("New"), { key: "ArrowLeft" });
    expect(row("Stage")).toHaveFocus();
    fireEvent.keyDown(row("Stage"), { key: "o" });
    expect(field).toHaveFocus();
  });

  it("opens on F, but not while typing", () => {
    render(<Harness />);
    fireEvent.keyDown(screen.getByLabelText("Search"), { key: "f", code: "KeyF" });
    expect(search()).toBeNull();
    fireEvent.keyDown(document.body, { key: "f", code: "KeyF", ctrlKey: true });
    expect(search()).toBeNull();
    fireEvent.keyDown(document.body, { key: "а", code: "KeyF" });
    expect(search()).toBeInTheDocument();
  });

  it("changes a set filter from its chip and clears them all", () => {
    render(<Harness />);
    openMenu();
    fireEvent.click(box("Unread"));
    fireEvent.click(row("Owner"), { detail: 1 });
    fireEvent.click(box("Ada"));
    fireEvent.click(row("Stage"), { detail: 1 });
    fireEvent.click(box("Won"));
    fireEvent.click(screen.getByRole("button", { name: "Owner: Ada" }), { detail: 1 });
    fireEvent.click(within(screen.getByRole("menu", { name: "Owner" })).getByRole("menuitemcheckbox", { name: "Ben" }));
    expect(chip("owner")).toHaveTextContent("OwnerisBen");
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(document.querySelector("[data-expand-surface=y]")).toHaveAttribute("data-state", "closed");
  });
});
