import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TimelineMessage } from "../../onno-crm-starter/src/main/ui/ChatTimeline";
import type { Config } from "../../onno-crm-starter/src/main/ui/CrmWorkspace";
import type { CrmMessage } from "../../onno-crm-starter/src/main/ui/crmModel";

afterEach(cleanup);
const message = (over: Partial<CrmMessage>) => ({ id: "m1", direction: "INBOUND", channel: "WEB_CHAT", authorName: "Anna", body: "See https://example.com/villa",
  sentAt: "2026-11-09T08:00:00Z", deliveryStatus: "SENT", attachments: [], ...over }) as unknown as CrmMessage;

it("copies a message's text from its right-click menu, and leaves links to the browser", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(<TimelineMessage message={message({})} retry={() => {}} busy={false} />);
  expect(fireEvent.contextMenu(screen.getByRole("link"))).toBe(true);
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.contextMenu(screen.getByText("Anna"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy text" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("See https://example.com/villa"));
  expect(screen.queryByRole("menu")).toBeNull();
});

it("offers to retry a reply that failed", () => {
  const retry = vi.fn();
  const config = { actions: [{ key: "retry", label: "Retry", visible: true }] } as unknown as Config;
  render(<TimelineMessage message={message({ direction: "OUTBOUND", deliveryStatus: "FAILED", body: "Hello" })} config={config} retry={retry} busy={false} />);
  fireEvent.contextMenu(screen.getByText("Hello"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
});
