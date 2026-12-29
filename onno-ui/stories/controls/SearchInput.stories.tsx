import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { OptionGroupLabel, OptionListMessage, SearchInput, Spinner, initials, optionRowClass } from "@onno/ui";

/** The one search box: a magnifier, the text and a clear button. `variant="menu"` tops a popover list. */
const meta = {
  title: "Controls/SearchInput",
  component: SearchInput,
  parameters: { onno: { model: false } },
  args: { value: "", onValueChange: () => {} },
  decorators: [(Story) => <div className="max-w-sm"><Story /></div>],
} satisfies Meta<typeof SearchInput>;

export default meta;
type Story = StoryObj<typeof meta>;

const people = ["Ada Lovelace", "Grace Hopper", "Alan Turing"];

export const Field: Story = {
  render: function Field(args) {
    const [value, setValue] = useState("Dune");
    return <SearchInput {...args} value={value} onValueChange={setValue} />;
  },
};

/** The parts of an own option list: search, a group label, rows (`data-active` lights one), a message. */
export const OptionList: Story = {
  render: function OptionList(args) {
    const [value, setValue] = useState("");
    const found = people.filter((name) => name.toLowerCase().includes(value.toLowerCase()));
    return (
      <div className="overflow-hidden rounded-overlay bg-popover shadow-raised">
        <SearchInput {...args} variant="menu" value={value} onValueChange={setValue} />
        <div className="p-1" role="listbox" aria-label="People">
          {found.length ? <OptionGroupLabel>People</OptionGroupLabel> : <OptionListMessage>Nothing found</OptionListMessage>}
          {found.map((name, index) => (
            <div key={name} role="option" aria-selected={false} data-active={index === 0 || undefined} className={optionRowClass}>
              <span aria-hidden="true" className="grid size-5 place-items-center rounded-full bg-muted text-[10px]">{initials(name)}</span>
              {name}
            </div>
          ))}
        </div>
      </div>
    );
  },
};

export const Busy: Story = {
  render: () => <OptionListMessage><Spinner label="Loading" /></OptionListMessage>,
};
