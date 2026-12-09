import type { Meta, StoryObj } from "@storybook/react-vite";
import { PeriodClose } from "@onno/ui";

/**
 * Period-close administration: the closes in force, close and reopen forms (a reopen needs a
 * reason) and the audit trail. Register it on an admin page gated on `features.periodClose`; the
 * server enforces who may close and reopen.
 */
const meta = {
  title: "Widgets/PeriodClose",
  component: PeriodClose,
} satisfies Meta<typeof PeriodClose>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const ShortAudit: Story = { args: { title: "Closed periods", auditRows: 5 } };
