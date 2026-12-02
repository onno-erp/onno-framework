import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useViewport } from "@/lib/viewport";
import { stubScreenWidth } from "./viewport-fixtures";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the shell's shared viewport", () => {
  it.each([[700, "mobile"], [911, "tablet"], [960, "tablet"], [1024, "desktop"]] as const)(
    "uses the shared CSS breakpoint at %dpx", (width, expected) => {
      stubScreenWidth(width);
      expect(renderHook(() => useViewport()).result.current).toBe(expected);
    },
  );

  it("follows media-query changes without a separate window resize listener", () => {
    const width = stubScreenWidth(1280);
    const { result } = renderHook(() => useViewport());
    expect(result.current).toBe("desktop");
    width.resize(900);
    expect(result.current).toBe("tablet");
    width.resize(700);
    expect(result.current).toBe("mobile");
  });
});
