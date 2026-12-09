import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { defaultNavigation, isEntitySurface, type AppModel } from "@/lib/app-model";
import { findEntity } from "@/lib/model-store";
import { buildNavigation } from "@/lib/app-config";
import { InformationRegisterSurface } from "@/components/lists/information-register-surface";
import type { ListDescriptor } from "@/components/lists/entity-list";

vi.mock("@/components/lists/entity-list", () => ({
  EntityListView: ({ list, queryParams, headerExtra }: { list: ListDescriptor; queryParams?: unknown; headerExtra?: import("react").ReactNode }) =>
    <div>{headerExtra}<output data-testid="query">{JSON.stringify({ filters: list.filters, queryParams })}</output></div>,
}));
const model: AppModel = {
  user: { username: "u", displayName: "User", avatarUrl: "", roles: [], permissions: [], unrestricted: false }, roles: [],
  features: { comments: false, notifications: false }, entities: [], constants: [],
  informationRegisters: [{ logicalName: "Rates", name: "rates", route: "/information-registers/rates", title: "Rates", context: "Finance", periodic: true }],
};
const list: ListDescriptor = { kind: "registers", name: "rates", title: "Rates", columns: [], searchable: false,
  sort: { column: "_period", descending: true }, newUrl: null, canWrite: false, pageSize: 50,
  filters: [
    { key: "period", column: "_period", label: "Date", type: "dateRange", options: [] },
    { key: "book", column: "book", label: "Book", type: "multiOptions", optionsFrom: "Books", options: [] },
  ] };
afterEach(cleanup);

describe("information-register surfaces", () => {
  it("resolves readable registers in default and authored navigation and recognizes direct routes", () => {
    expect(defaultNavigation(model)).toEqual([{ title: "Finance", items: [{ label: "Rates", icon: "chart-column", path: "/information-registers/rates" }] }]);
    expect(findEntity(model, "Rates")?.route).toBe("/information-registers/rates");
    expect(buildNavigation({ navigation: [{ title: "Reports", items: ["Rates", "/information-registers/rates"] }] }, model, () => true)[0].items).toHaveLength(2);
    expect(buildNavigation({ navigation: [{ items: ["Rates", "/information-registers/rates"] }] }, { ...model, informationRegisters: [] }, () => true)).toEqual([]);
    expect(isEntitySurface("/information-registers/rates?sort=rate")).toBe(true);
  });
  it("switches periodic registers between history and a fixed end-of-day slice", () => {
    render(<InformationRegisterSurface register={{ periodic: true, list }} />);
    expect(screen.getByTestId("query").textContent).toContain('"_period"');
    fireEvent.click(screen.getByText("Latest values"));
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-11-10" } });
    expect(JSON.parse(screen.getByTestId("query").textContent!)).toEqual({ filters: [list.filters![1]], queryParams: { at: ["2026-11-10T23:59:59.999999"] } });
    fireEvent.click(screen.getByText("History"));
    expect(screen.queryByLabelText("Date")).toBeNull();
    expect(screen.getByTestId("query").textContent).toContain('"_period"');
  });
  it("shows no slice controls for non-periodic registers", () => {
    render(<InformationRegisterSurface register={{ periodic: false, list }} route={{ path: "/information-registers/rates?mode=latest&at=2026-11-16", change: vi.fn() }} />);
    expect(screen.queryByText("Latest values")).toBeNull();
    expect(JSON.parse(screen.getByTestId("query").textContent!).queryParams).toBeUndefined();
  });
  it("restores a copied slice link and responds to route history changes", () => {
    const change = vi.fn();
    const path = "/information-registers/rates?mode=latest&at=2026-11-16&sort=rate&f.book=b7";
    const view = render(<InformationRegisterSurface register={{ periodic: true, list }} route={{ path, change }} />);
    expect(screen.getByLabelText("Date")).toHaveValue("2026-11-16");
    expect(JSON.parse(screen.getByTestId("query").textContent!).queryParams).toEqual({ at: ["2026-11-16T23:59:59.999999"] });
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-11-17" } });
    const next = new URL(change.mock.calls[0][0], "http://localhost");
    expect(next.searchParams.get("at")).toBe("2026-11-17");
    expect(next.searchParams.get("sort")).toBe("rate");
    expect(next.searchParams.get("f.book")).toBe("b7");
    expect(change.mock.calls[0][1]).toBe(false);
    view.rerender(<InformationRegisterSurface register={{ periodic: true, list }} route={{ path: "/information-registers/rates", change }} />);
    expect(screen.queryByLabelText("Date")).toBeNull();
    view.rerender(<InformationRegisterSurface register={{ periodic: true, list }} route={{ path, change }} />);
    expect(screen.getByLabelText("Date")).toHaveValue("2026-11-16");
    fireEvent.click(screen.getByText("History"));
    const history = new URL(change.mock.calls.at(-1)![0], "http://localhost");
    expect(history.searchParams.has("mode")).toBe(false);
    expect(history.searchParams.has("at")).toBe(false);
    expect(history.searchParams.get("f.book")).toBe("b7");
  });
  it.each(["2026-02-29", "2026-11-31", "2026-13-01", "0000-01-01", "not-a-date", "2026-11-16T12:00:00", ""])("falls back to history for invalid date %s", at => {
    render(<InformationRegisterSurface register={{ periodic: true, list }} route={{ path: `/information-registers/rates?mode=latest&at=${at}`, change: vi.fn() }} />);
    expect(screen.queryByLabelText("Date")).toBeNull();
    expect(JSON.parse(screen.getByTestId("query").textContent!).queryParams).toBeUndefined();
  });
  it("uses today's local date when a latest link has no date, and accepts leap days", () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const change = vi.fn();
    const view = render(<InformationRegisterSurface register={{ periodic: true, list }} route={{ path: "/information-registers/rates?mode=latest", change }} />);
    expect(screen.getByLabelText("Date")).toHaveValue(today);
    view.rerender(<InformationRegisterSurface register={{ periodic: true, list }} route={{ path: "/information-registers/rates?mode=latest&at=2028-02-29", change }} />);
    expect(screen.getByLabelText("Date")).toHaveValue("2028-02-29");
    view.rerender(<InformationRegisterSurface register={{ periodic: true, list }} route={{ path: "/information-registers/rates?mode=unknown&at=2028-02-29", change }} />);
    expect(screen.queryByLabelText("Date")).toBeNull();
  });
});
