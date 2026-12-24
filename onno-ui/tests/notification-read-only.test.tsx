import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NotificationsProvider, useNotifications } from "@/lib/notification-store";
import { MessagesProvider } from "@/providers/messages-provider";

const backend = vi.hoisted(() => ({
  config: vi.fn(),
  notifications: {
    list: vi.fn().mockResolvedValue({ rows: [{ id: "one", unread: true }], unreadCount: 1 }),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  },
}));
vi.mock("@/lib/shell-backend", () => ({ shellBackend: () => backend }));
vi.mock("@/hooks/use-ui-events", () => ({ useUiEvents: () => {} }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function mount(readOnly: boolean) {
  backend.config.mockResolvedValue({ readOnly });
  const { result } = renderHook(useNotifications, {
    wrapper: ({ children }) => (
      <MessagesProvider><NotificationsProvider>{children}</NotificationsProvider></MessagesProvider>
    ),
  });
  await waitFor(() => expect(result.current.unreadCount).toBe(1));
  return result;
}

it("does not submit read receipts or clear the badge in read-only mode", async () => {
  const store = await mount(true);
  await act(() => store.current.markRead("one"));
  await act(() => store.current.markAllRead());
  expect(backend.notifications.markRead).not.toHaveBeenCalled();
  expect(backend.notifications.markAllRead).not.toHaveBeenCalled();
  expect(store.current.items[0].unread).toBe(true);
  expect(store.current.unreadCount).toBe(1);
});

it.each(["single", "all"])("only applies a confirmed %s receipt in writable mode", async (mode) => {
  const store = await mount(false);
  const api = mode === "single" ? backend.notifications.markRead : backend.notifications.markAllRead;
  const submit = () => mode === "single" ? store.current.markRead("one") : store.current.markAllRead();
  api.mockRejectedValueOnce(new Error("403")).mockResolvedValueOnce({ unreadCount: 0 });
  await act(submit);
  expect(store.current.items[0].unread).toBe(true);
  expect(store.current.unreadCount).toBe(1);
  await act(submit);
  expect(store.current.items[0].unread).toBe(false);
  expect(store.current.unreadCount).toBe(0);
});
