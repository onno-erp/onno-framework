import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyComponent } from "@/lib/lazy-component";

afterEach(cleanup);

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
      expect(await screen.findByText("Calendar failed to render")).toBeVisible();
      expect(screen.getByText("Chunk unavailable")).toBeVisible();
      expect(screen.getByText("Other widget")).toBeVisible();
    } finally {
      errorLog.mockRestore();
    }
  });
});
