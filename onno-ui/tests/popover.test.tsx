import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Popover, PopoverContent, PopoverTrigger } from "../src/components/ui/popover";

it("hands its props to the child of an asChild content", () => {
  render(<Popover open>
    <PopoverTrigger>Open</PopoverTrigger>
    <PopoverContent asChild className="mine"><section data-testid="own">Text</section></PopoverContent>
  </Popover>);
  const own = screen.getByTestId("own");
  expect(own.getAttribute("role")).toBe("dialog");
  expect(own.className).toContain("mine");
  expect(own.dataset.state).toBe("open");
});
