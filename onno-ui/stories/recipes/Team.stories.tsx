import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button, Calendar, EntityList, Page, Row, openRecord, useHasRole } from "@onno/ui";

/**
 * A calendar beside a staff list — the example's `pages/TeamPage.tsx`. Header actions are ordinary
 * React gated with `useHasRole`; `openRecord` opens a new record form in the workspace.
 */
const meta = {
  title: "Recipes/Team",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function TeamPage() {
  const canCreate = useHasRole("MANAGER", "ADMIN");
  return (
    <Page
      title="Team"
      subtitle="Upcoming events and staff availability"
      actions={canCreate ? <Button size="sm" onClick={() => openRecord("Schedule Events")}>New team event</Button> : null}
    >
      <Row widths={[2, 1]}>
        <Calendar
          title="Upcoming team events"
          entity="Schedule Events"
          start="startsAt"
          end="endsAt"
          allDay={false}
          itemTitle={(event) => event.subject as string}
          subtitle={(event) => event.number as string}
          hint="Open an event to manage participants; drag it to reschedule."
        />
        <EntityList entity="Employees" />
      </Row>
    </Page>
  );
}

export const Default: Story = { render: () => <TeamPage /> };
