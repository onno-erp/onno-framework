import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "@/components/ui/toast";
import { stubScreenWidth } from "./viewport-fixtures";

const viewport = () => document.querySelector<HTMLElement>(".onno-toaster")!;
const layout = () => [viewport().dataset.side, viewport().dataset.align, viewport().dataset.density];

describe("Toaster", () => {
  afterEach(() => { act(() => toast.dismiss()); cleanup(); vi.unstubAllGlobals(); });

  it("mounts the canonical Base UI viewport", () => {
    render(<Toaster />);
    expect(viewport()).toBeInTheDocument();
    expect(viewport()).not.toHaveAttribute("data-expanded");
    expect(layout()).toEqual(["bottom", "right", "comfortable"]);
  });

  it("is compact and as wide as the screen on a phone", () => {
    stubScreenWidth(390);
    render(<Toaster />);
    expect(layout()).toEqual(["bottom", "center", "compact"]);
  });

  it("follows the app's settings, with `mobile` overriding only what it names", () => {
    const settings = { position: "top-left", density: "comfortable", mobile: { position: "bottom-center" } } as const;
    const desktop = render(<Toaster settings={settings} />);
    expect(layout()).toEqual(["top", "left", "comfortable"]);
    desktop.unmount();

    stubScreenWidth(390);
    render(<Toaster settings={settings} />);
    expect(layout()).toEqual(["bottom", "center", "comfortable"]);
  });

  it("shows a toast's own icon, or none", async () => {
    render(<Toaster />);
    act(() => { toast("Shipped", { icon: <i data-testid="own" /> }); });
    expect(await screen.findByTestId("own")).toBeInTheDocument();
    act(() => { toast.dismiss(); toast("Copied", { icon: false }); });
    const copied = (await screen.findByText("Copied")).closest(".onno-toast")!;
    expect(copied.querySelector(".onno-toast__icon")).toBeNull();
  });

  it("rises above the on-screen keyboard, which pinch zoom is not", () => {
    const keyboard = Object.assign(new EventTarget(), { scale: 1, height: window.innerHeight, offsetTop: 0 });
    vi.stubGlobal("visualViewport", keyboard);
    render(<Toaster />);
    const inset = () => document.documentElement.style.getPropertyValue("--onno-toast-keyboard");
    expect(inset()).toBe("0px");
    keyboard.height = window.innerHeight - 300;
    keyboard.dispatchEvent(new Event("resize"));
    expect(inset()).toBe("300px");
    keyboard.scale = 2;
    keyboard.dispatchEvent(new Event("resize"));
    expect(inset()).toBe("0px");
  });
});
