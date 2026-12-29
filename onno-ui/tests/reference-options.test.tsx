import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { searchRefOptions, getPickerList } = vi.hoisted(() => ({ searchRefOptions: vi.fn(), getPickerList: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { searchRefOptions, getPickerList, getCatalogItem: () => new Promise(() => {}), rememberRefPick: () => Promise.resolve() } }));

import { RefSelect } from "@/components/fields/ref-select";
import type { ListColumn } from "@/components/lists/entity-list";
import { queryClient } from "@/lib/query";
import { referenceDetails, resolveSecondary } from "@/lib/reference-options";
import type { EntityRecord } from "@/lib/types";

const t = ((key: string) => key) as never;
const col = (fieldName: string, extra: Partial<ListColumn> = {}): ListColumn =>
  ({ columnName: fieldName, fieldName, label: fieldName, width: "", ...extra });
const details = (row: EntityRecord, columns: ListColumn[], secondary?: string[]) =>
  referenceDetails(row, { all: columns, listed: columns }, secondary, t);

describe("what tells two records of one name apart", () => {
  it("lets the field choose, then the target, then leaves it to the metadata", () => {
    const target = [{ reference: { secondary: ["city", "email"] } }];
    expect(resolveSecondary("phone", target)).toEqual(["phone"]);
    expect(resolveSecondary(["phone", "city"], target)).toEqual(["phone", "city"]);
    expect(resolveSecondary([], target)).toEqual([]);
    expect(resolveSecondary(undefined, target)).toEqual(["city", "email"]);
    expect(resolveSecondary(undefined, [])).toBeUndefined();
  });

  it("shows the named fields in their order, formatted as in the list, without the empty ones", () => {
    const columns = [col("email"), col("price", { format: { money: "USD" }, type: "number" })];
    expect(details({ id: "1", description: "Dune", price: 12.5, email: "" }, columns, ["price", "email"])).toEqual(["$12.50"]);
  });

  it("never shows a secret", () => {
    expect(details({ id: "1", description: "A", token: "__SECRET_SET__" }, [col("token")], ["token"])).toEqual([]);
  });

  it("defaults to two informative columns, then the code", () => {
    const columns = [col("description"), col("photo", { input: "avatar" }), col("pages", { type: "number" }), col("city"), col("email"), col("phone")];
    expect(details({ id: "1", description: "Ann", photo: "/x.png", pages: 3, city: "Paris", email: "a@b.c", phone: "1", code: "C-0007" }, columns))
      .toEqual(["Paris", "a@b.c"]);
    expect(details({ id: "1", description: "Ann", city: "Paris", code: "C-7" }, columns)).toEqual(["Paris", "C-7"]);
  });
});

describe("reference options", () => {
  afterEach(() => { cleanup(); queryClient.clear(); searchRefOptions.mockReset(); getPickerList.mockReset(); });

  function openPicker(props: Partial<Parameters<typeof RefSelect>[0]> = {}) {
    const onChange = vi.fn();
    render(<RefSelect aria-label="Customer" targetName="Customers" onChange={onChange} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Customer" }));
    return onChange;
  }

  it("puts the details under each name", async () => {
    getPickerList.mockResolvedValue({ kind: "catalogs", name: "Customers", columns: [col("city"), col("email")], sort: {}, filters: [] });
    searchRefOptions.mockResolvedValue([
      { id: "1", description: "Ann Bell", city: "Paris" }, { id: "2", description: "Ann Bell", city: "Rome" },
    ]);
    openPicker();
    expect(await screen.findByRole("option", { name: /Ann Bell.*Paris/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Ann Bell.*Rome/ })).toBeInTheDocument();
  });

  it("moves with the arrows past a disabled option and picks with Enter", async () => {
    getPickerList.mockReturnValue(new Promise(() => {}));
    searchRefOptions.mockResolvedValue([
      { id: "1", description: "Ann" }, { id: "2", description: "Bea", _optionDisabled: true }, { id: "3", description: "Cid" },
    ]);
    const onChange = openPicker();
    await screen.findByRole("option", { name: "Cid" });
    const search = screen.getByRole("combobox");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(search.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Cid" }).id);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("3");
  });

  it("says a search failed and tries again", async () => {
    getPickerList.mockReturnValue(new Promise(() => {}));
    searchRefOptions.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([{ id: "1", description: "Ann" }]);
    openPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Try again|Retry/ }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Ann" })).toBeInTheDocument());
  });

  /** An answer the test gives when it wants. */
  function deferred() {
    let answer!: (items: EntityRecord[]) => void;
    const promise = new Promise<EntityRecord[]>((resolve) => { answer = resolve; });
    return { promise, answer: async (items: EntityRecord[]) => { await act(async () => { answer(items); }); } };
  }
  const names = () => screen.getAllByRole("option").map((option) => option.textContent);
  const Ann = { id: "1", description: "Ann" };
  const Bea = { id: "2", description: "Bea" };
  const Cid = { id: "3", description: "Cid" };
  const field = (props: Partial<Parameters<typeof RefSelect>[0]> = {}) =>
    <RefSelect aria-label="Customer" targetName="Customers" onChange={vi.fn()} {...props} />;
  const trigger = () => screen.getByRole("button", { name: "Customer" });

  /** Opens, closes and opens again: the known options show while they are read anew. */
  async function reopened(first: EntityRecord[], onChange = vi.fn()) {
    getPickerList.mockReturnValue(new Promise(() => {}));
    const second = deferred();
    searchRefOptions.mockResolvedValueOnce(first).mockReturnValueOnce(second.promise);
    render(field({ onChange }));
    fireEvent.click(trigger());
    await screen.findByRole("option", { name: String(first[0].description) });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    fireEvent.click(trigger());
    await waitFor(() => expect(searchRefOptions).toHaveBeenCalledTimes(2));
    return { second, onChange };
  }

  it("keeps the keyboard on its record when the options are read again", async () => {
    const { second, onChange } = await reopened([Ann, Bea, Cid]);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    await second.answer([{ ...Ann }, { ...Bea }, { ...Cid }]);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("3");
  });

  it("keeps the options in place when a re-read brings another order or a new recent one", async () => {
    const { second } = await reopened([{ ...Ann, _recent: true }, Bea]);
    await second.answer([{ ...Cid, _recent: true }, { ...Bea, _recent: true }, Ann]);
    expect(names()).toEqual(["Ann", "Bea", "Cid"]);
    expect(document.querySelectorAll("[data-onno-recent]")).toHaveLength(1);
  });

  it("does not pick an option left from an earlier search or constraint", async () => {
    getPickerList.mockReturnValue(new Promise(() => {}));
    const next = deferred();
    searchRefOptions.mockResolvedValueOnce([Ann, Bea]).mockReturnValue(next.promise);
    const onChange = vi.fn();
    const view = render(field({ onChange, where: { city: "Paris" } }));
    fireEvent.click(trigger());
    await screen.findByRole("option", { name: "Bea" });
    view.rerender(field({ onChange, where: { city: "Rome" } }));
    fireEvent.click(screen.getByRole("option", { name: "Bea" }));
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(searchRefOptions).toHaveBeenCalledTimes(2));
    await next.answer([Cid]);
    fireEvent.click(screen.getByRole("option", { name: "Cid" }));
    expect(onChange).toHaveBeenCalledWith("3");
  });

  it("does not take a highlighted option that became unavailable, nor another in its place", async () => {
    const { second, onChange } = await reopened([Ann, Bea, Cid]);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    await second.answer([Ann, { ...Bea, _optionDisabled: true }, Cid]);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps the focus in the field when its value is cleared by the form", () => {
    getPickerList.mockReturnValue(new Promise(() => {}));
    function Host() {
      const [value, setValue] = useState<string | null>("1");
      return field({ value, valueLabel: "Ann", clearable: true, onChange: setValue });
    }
    render(<Host />);
    const before = trigger();
    fireEvent.click(document.querySelector("[data-field-clear]")!);
    expect(document.querySelector("[data-field-clear]")).toBeNull();
    expect(trigger()).toBe(before);
    expect(before).toHaveFocus();
  });

  it("does not bring up the keyboard on touch", async () => {
    getPickerList.mockReturnValue(new Promise(() => {}));
    searchRefOptions.mockResolvedValue([Ann]);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    try {
      openPicker();
      await screen.findByRole("option", { name: "Ann" });
      expect(screen.getByRole("combobox")).not.toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("points at no option while they could not be read", async () => {
    getPickerList.mockReturnValue(new Promise(() => {}));
    searchRefOptions.mockResolvedValueOnce([Ann]).mockRejectedValue(new Error("offline"));
    openPicker();
    await screen.findByRole("option", { name: "Ann" });
    const search = screen.getByRole("combobox");
    expect(search).toHaveAttribute("aria-activedescendant");
    fireEvent.change(search, { target: { value: "b" } });
    // Nor while the options on screen still answer the text before.
    expect(search).not.toHaveAttribute("aria-activedescendant");
    await screen.findByRole("button", { name: /Try again|Retry/ });
    expect(search).not.toHaveAttribute("aria-activedescendant");
    expect(search).toHaveAttribute("aria-expanded", "false");
  });
});
