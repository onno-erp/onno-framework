import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useViewport } from "@/lib/viewport";
import { useShellLayout } from "@/views/app-shell";
import { stubScreenWidth } from "./viewport-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useShellLayout", () => {
  it.each([false, true])("uses the mobile shell below 768px (fine pointer: %s)", (finePointer) => {
    const screenWidth = stubScreenWidth(700, { finePointer });
    const { result } = renderHook(() => useShellLayout());
    expect(result.current).toBe("mobile");
    screenWidth.resize(767.99);
    expect(result.current).toBe("mobile");
    screenWidth.resize(768);
    expect(result.current).toBe(finePointer ? "desktop" : "tablet");
  });

  it.each([911, 960])("keeps the desktop shell at %d CSS px on a scaled laptop", (width) => {
    stubScreenWidth(width, { finePointer: true });
    // The shell keeps the sidebar while other responsive surfaces use the shared device class.
    const { result } = renderHook(() => ({ viewport: useViewport(), shell: useShellLayout() }));
    expect(result.current).toEqual({ viewport: "tablet", shell: "desktop" });
  });

  it("gives touch devices the tablet shell until 1024px", () => {
    const screenWidth = stubScreenWidth(1023.99);
    const { result } = renderHook(() => useShellLayout());
    expect(result.current).toBe("tablet");
    screenWidth.resize(1024);
    expect(result.current).toBe("desktop");
  });

  it("reacts to pointer changes at tablet widths and unsubscribes on unmount", () => {
    const screenWidth = stubScreenWidth(900);
    const { result, unmount } = renderHook(() => useShellLayout());
    expect(result.current).toBe("tablet");
    screenWidth.setFinePointer(true);
    expect(result.current).toBe("desktop");
    screenWidth.setFinePointer(false);
    expect(result.current).toBe("tablet");
    unmount();
    expect(screenWidth.listenerCount()).toBe(0);
  });

  it("handles missing matchMedia or an undefined fine-pointer query safely", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(renderHook(() => useShellLayout()).result.current).toBe("desktop");

    vi.stubGlobal("matchMedia", (query: string) =>
      query === "(pointer: fine)"
        ? undefined
        : {
            media: query,
            matches: query.includes("1024"),
            addEventListener() {},
            removeEventListener() {},
          }
    );
    expect(renderHook(() => useShellLayout()).result.current).toBe("tablet");
  });
});
