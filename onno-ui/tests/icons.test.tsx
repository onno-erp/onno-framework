import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forwardRef } from "react";
import { lazyComponent } from "@/lib/lazy-component";
import { Icon } from "@/lib/icons";

const registry = vi.hoisted(() => ({ reads: vi.fn(), loadTruck: vi.fn(), loadFlaky: vi.fn() }));
vi.mock("lucide-react/dynamicIconImports", () => {
  registry.reads();
  registry.loadTruck.mockResolvedValue({ default: (props: { size?: number; color?: string; className?: string }) => <svg data-testid="named-truck" width={props.size} stroke={props.color} className={props.className} /> });
  return { default: { truck: registry.loadTruck, "retry-icon": registry.loadFlaky } };
});
afterEach(cleanup);

describe("on-demand named icons", () => {
  it("renders supplied components immediately without loading the registry", () => {
    const Direct = forwardRef<SVGSVGElement>(() => <svg data-testid="direct-icon" />);
    render(<Icon icon={Direct} />);
    expect(screen.getByTestId("direct-icon")).toBeInTheDocument();
    expect(registry.reads).not.toHaveBeenCalled();
  });

  it("loads a named icon once and preserves its display props across remounts", async () => {
    const view = render(<Icon name="truck" size={24} color="red" className="test-icon" />);
    const icon = await screen.findByTestId("named-truck");
    expect(icon).toHaveAttribute("width", "24");
    expect(icon).toHaveAttribute("stroke", "red");
    expect(icon).toHaveClass("test-icon");
    expect(registry.loadTruck).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<Icon name="truck" size={16} />);
    expect(screen.getByTestId("named-truck")).toHaveAttribute("width", "16");
    expect(registry.loadTruck).toHaveBeenCalledTimes(1);
  });

  it.each(["unknown-icon", "toString", "constructor"])("falls back to a circle for %s", async (name) => {
    const view = render(<Icon name={name} size={20} />);
    // The fallback is the ordinary Lucide Circle, including its size and stroke conventions.
    await vi.waitFor(() => expect(view.container.querySelector("svg.lucide-circle")).not.toBeNull());
    expect(view.container.querySelector("svg")).toHaveAttribute("width", "20");
  });

  it("evicts a rejected icon so retrying its parent widget can recover", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      registry.loadFlaky.mockRejectedValue(new Error("Icon request failed"));
      const Widget = lazyComponent(async () => ({ default: () => <Icon name="retry-icon" /> }), "Chart");
      render(<Widget />);
      expect(await screen.findByRole("alert")).toHaveTextContent("Icon request failed");
      const failedAttempts = registry.loadFlaky.mock.calls.length;
      registry.loadFlaky.mockResolvedValue({ default: () => <svg data-testid="recovered-icon" /> });
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByTestId("recovered-icon")).toBeInTheDocument();
      expect(registry.loadFlaky).toHaveBeenCalledTimes(failedAttempts + 1);
    } finally {
      errorLog.mockRestore();
    }
  });

});
