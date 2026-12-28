import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { CheckMark } from "../src/components/ui/checkbox";

const mark = (root: HTMLElement) => root.querySelector('[data-slot="checkbox-indicator"]');

it("renders nothing for a row that was never checked", () => {
  const { container } = render(<CheckMark checked={false} />);
  expect(mark(container)).toBeNull();
});

it("shares the checkbox's animated slot and stays mounted to fade out", () => {
  const { container, rerender } = render(<CheckMark checked={false} />);
  rerender(<CheckMark checked />);
  expect(mark(container)?.getAttribute("data-state")).toBe("checked");
  rerender(<CheckMark checked={false} />);
  expect(mark(container)?.getAttribute("data-state")).toBe("unchecked");
  expect(mark(container)?.getAttribute("aria-hidden")).toBe("true");
});

it("marks a check that was there from the start, so opening a menu does not redraw it", () => {
  const { container, rerender } = render(<CheckMark checked />);
  expect(mark(container)).toHaveAttribute("data-initial");
  rerender(<CheckMark checked={false} />);
  rerender(<CheckMark checked />);
  expect(mark(container)).not.toHaveAttribute("data-initial");
});
