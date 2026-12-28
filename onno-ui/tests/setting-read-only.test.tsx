import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Setting } from "@/components/widgets/setting";
import { ReadOnlyContext } from "@/lib/read-only";
import { queryClient } from "@/lib/query";
import { api } from "@/lib/api";

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

it("shows locked settings and only saves after write access returns", async () => {
  vi.spyOn(api, "getSettings").mockResolvedValue([
    { name: "Company", type: "String", value: "Acme" },
    { name: "Active", type: "Boolean", value: true },
  ]);
  const save = vi.spyOn(api, "saveSettings").mockResolvedValue(undefined);
  const page = (locked: boolean) => <ReadOnlyContext.Provider value={locked}>
    <Setting constant="Company" />
    <Setting constant="Active" />
  </ReadOnlyContext.Provider>;
  const view = render(page(true));
  expect(await screen.findByDisplayValue("Acme")).toBeDisabled();
  expect(await screen.findByRole("switch")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(save).not.toHaveBeenCalled();

  view.rerender(page(false));
  expect(screen.getByRole("switch")).toBeEnabled();
  const field = screen.getByDisplayValue("Acme");
  expect(field).toBeEnabled();
  fireEvent.change(field, { target: { value: "Updated" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
  await waitFor(() => expect(save).toHaveBeenCalledWith({ Company: "Updated" }, { silent: true }));
});
