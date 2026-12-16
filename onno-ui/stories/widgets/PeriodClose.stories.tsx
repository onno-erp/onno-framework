import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { PeriodClose } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";
import type { PeriodCloseAuditEntry, PeriodCloseState, PeriodLockView } from "../../src/lib/api";

const meta = {
  title: "Widgets/PeriodClose",
  component: PeriodClose,
  args: { scopes: ["global", "context:Sales", "context:Inventory"] },
} satisfies Meta<typeof PeriodClose>;

export default meta;
type Story = StoryObj<typeof meta>;

const sampleLocks: PeriodLockView[] = [
  { scope: "global", label: "All documents", closedThrough: "2026-10-31", state: "soft", updatedBy: "Alex Morgan" },
  { scope: "context:Sales", label: "Sales", closedThrough: "2026-11-30", state: "hard", updatedBy: "Alex Morgan" },
];

const monthEnds = ["2026-10-31", "2026-09-30", "2026-08-31", "2026-07-31", "2026-06-30"];
const sampleAudit: PeriodCloseAuditEntry[] = [
  { id: "sales-close", action: "CLOSE", scope: "context:Sales", previous: null, closedThrough: "2026-11-30",
    hard: true, actor: "Alex Morgan", at: "2026-12-01T10:00:00", reason: "Month-end review completed" },
  ...monthEnds.map((closedThrough, index) => ({
    id: `global-close-${closedThrough}`, action: "CLOSE", scope: "global", previous: monthEnds[index + 1] ?? null,
    closedThrough, actor: "Alex Morgan", at: `${closedThrough}T18:00:00`, reason: "Month-end review completed",
  })),
];

function periodCloseDemo(initial: PeriodCloseState, initialAudit: PeriodCloseAuditEntry[]) {
  return () => {
    let locks = [...initial.locks];
    let audit = [...initialAudit];
    return mockApi(
      http.get("/api/period-close", () => HttpResponse.json({ locks, canManage: initial.canManage })),
      http.get("/api/period-close/audit", ({ request }) => {
        if (!initial.canManage) return new HttpResponse(null, { status: 403 });
        const limit = Number(new URL(request.url).searchParams.get("limit") ?? 20);
        return HttpResponse.json(audit.slice(0, limit));
      }),
      http.post("/api/period-close/:operation", async ({ params, request }) => {
        if (!initial.canManage) return new HttpResponse(null, { status: 403 });
        const { scope, closedThrough, reason, hard } = await request.json() as {
          scope: string; closedThrough: string | null; reason?: string; hard?: boolean;
        };
        const previous = locks.find((lock) => lock.scope === scope);
        const reopening = params.operation === "reopen";
        const lock = {
          scope, closedThrough,
          state: !reopening && hard ? "hard" : "soft",
          label: previous?.label,
          updatedBy: "Demo manager",
        };
        locks = locks.filter((entry) => entry.scope !== scope);
        if (closedThrough) locks.push(lock);
        audit = [{
          id: crypto.randomUUID(), action: reopening ? "REOPEN" : "CLOSE", scope, closedThrough,
          previous: previous?.closedThrough ?? null, hard: lock.state === "hard",
          actor: lock.updatedBy, at: new Date().toISOString(), reason: reason ?? null,
        }, ...audit];
        return HttpResponse.json(lock);
      }),
    )();
  };
}

export const Default: Story = {
  beforeEach: periodCloseDemo({ locks: sampleLocks, canManage: true }, sampleAudit),
};

/** A manager setting up the first lock sees empty active locks and an empty activity log. */
export const NoActiveLocks: Story = {
  beforeEach: periodCloseDemo({ locks: [], canManage: true }, []),
};

/** Only the five most recent entries appear when the widget is embedded in a compact page. */
export const ShortAudit: Story = {
  args: { title: "Closed periods", auditRows: 5 },
  beforeEach: periodCloseDemo({ locks: sampleLocks, canManage: true }, sampleAudit),
};

/** A viewer can see which dates are locked without access to management actions or the audit. */
export const ReadOnly: Story = {
  beforeEach: periodCloseDemo({ locks: sampleLocks, canManage: false }, []),
};
