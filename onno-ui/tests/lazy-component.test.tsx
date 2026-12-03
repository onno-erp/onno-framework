import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lazyComponent } from "@/lib/lazy-component";

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("lazy component boundary", () => {
  it("loads only on first render, forwards props and reuses the implementation on remount", async () => {
    let resolve!: (module: { default: (props: { title: string }) => React.ReactNode }) => void;
    const load = vi.fn(() => new Promise<{ default: (props: { title: string }) => React.ReactNode }>((done) => { resolve = done; }));
    const Widget = lazyComponent(load, "Test widget", 240);
    expect(load).not.toHaveBeenCalled();
    const view = render(<><p>Page stays visible</p><Widget title="First" /></>);
    expect(screen.getByText("Page stays visible")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(screen.getByRole("status")).toHaveStyle({ minHeight: "240px" });
    await act(async () => resolve({ default: ({ title }) => <h2>{title}</h2> }));
    expect(screen.getByRole("heading", { name: "First" })).toBeVisible();
    view.rerender(<Widget title="Updated" />);
    expect(screen.getByRole("heading", { name: "Updated" })).toBeVisible();
    view.unmount();
    render(<Widget title="Remounted" />);
    expect(screen.getByRole("heading", { name: "Remounted" })).toBeVisible();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("contains a failed chunk request without removing neighbouring content", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const Widget = lazyComponent(async () => { throw new Error("Chunk unavailable"); }, "Calendar");
      render(<><p>Other widget</p><Widget /></>);
      expect(await screen.findByRole("alert")).toHaveTextContent("Calendar");
      expect(screen.getByText("Chunk unavailable")).toBeVisible();
      expect(screen.getByText("Other widget")).toBeVisible();
    } finally {
      errorLog.mockRestore();
    }
  });

  it("retries a rejected import, keeps current props and caches the recovered implementation", async () => {
    const load = vi.fn<() => Promise<{ default: (props: { title: string }) => React.ReactNode }>>()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValue({ default: ({ title }) => <h2>{title}</h2> });
    const Widget = lazyComponent(load, "Chart");
    const view = render(<Widget title="Before failure" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    view.rerender(<Widget title="Updated while offline" />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Updated while offline" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
    view.unmount();
    render(<Widget title="Recovered remount" />);
    expect(screen.getByRole("heading", { name: "Recovered remount" })).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("allows repeated retries and shows loading while a later request is pending", async () => {
    let resolve!: (value: { default: () => React.ReactNode }) => void;
    const load = vi.fn<() => Promise<{ default: () => React.ReactNode }>>()
      .mockRejectedValueOnce(new Error("First failure"))
      .mockRejectedValueOnce(new Error("Second failure"))
      .mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const Widget = lazyComponent(load, "Map");
    render(<Widget />);
    expect(await screen.findByRole("alert")).toHaveTextContent("First failure");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Second failure");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await act(async () => resolve({ default: () => <p>Map recovered</p> }));
    expect(screen.getByText("Map recovered")).toBeVisible();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("isolates retries from sibling state and other failed instances", async () => {
    const load = vi.fn<() => Promise<{ default: (props: { title: string }) => React.ReactNode }>>()
      .mockRejectedValueOnce(new Error("Chunk unavailable"))
      .mockResolvedValue({ default: ({ title }) => <h2>{title}</h2> });
    const Widget = lazyComponent(load, "Calendar");
    render(<><input aria-label="Unsaved note" defaultValue="Keep this" /><section aria-label="First"><Widget title="First recovered" /></section><section aria-label="Second"><Widget title="Second recovered" /></section></>);
    const first = screen.getByRole("region", { name: "First" });
    const second = screen.getByRole("region", { name: "Second" });
    await within(first).findByRole("alert");
    await within(second).findByRole("alert");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Edited note" } });
    fireEvent.click(within(first).getByRole("button", { name: "Try again" }));
    expect(await within(first).findByRole("heading")).toHaveTextContent("First recovered");
    expect(within(second).getByRole("alert")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue("Edited note");
    fireEvent.click(within(second).getByRole("button", { name: "Try again" }));
    expect(await within(second).findByRole("heading")).toHaveTextContent("Second recovered");
    expect(screen.getByRole("textbox")).toHaveValue("Edited note");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("can recover from an implementation render error without reloading the page", async () => {
    const load = vi.fn(async () => ({ default: ({ broken }: { broken: boolean }) => {
      if (broken) throw new Error("Renderer failed");
      return <h2>Renderer recovered</h2>;
    } }));
    const Widget = lazyComponent(load, "Kanban");
    const view = render(<Widget broken />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Renderer failed");
    view.rerender(<Widget broken={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Renderer recovered" })).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });


  it.each([null, undefined, false, 0, "Offline"])("can retry a loader that rejects with %s", async (reason) => {
    const load = vi.fn<() => Promise<{ default: () => React.ReactNode }>>()
      .mockRejectedValueOnce(reason)
      .mockResolvedValue({ default: () => <h2>Recovered</h2> });
    const Widget = lazyComponent(load, "Chart");
    render(<Widget />);
    expect(await screen.findByRole("alert")).toHaveTextContent(String(reason));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Recovered" })).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });

});
