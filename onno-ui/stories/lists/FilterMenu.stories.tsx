import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CircleDot, Mail, MapPin, UserRound } from "lucide-react";
import { FilterChips, FilterMenu, type FilterMenuItem } from "@/components/lists/filter-menu";

function Example() {
  const [unread, setUnread] = useState<string[]>([]);
  const [status, setStatus] = useState<string[]>(["open"]);
  const [owner, setOwner] = useState<string[]>([]);
  const [city, setCity] = useState("");
  const [dates, setDates] = useState({ from: "", to: "" });
  const [total, setTotal] = useState({ from: "", to: "" });
  const items: FilterMenuItem[] = [
    { key: "unread", label: "Unread", icon: Mail, options: [{ value: "yes", label: "Unread" }], selected: unread, onChange: setUnread },
    { key: "status", label: "Status", icon: CircleDot, multi: true, selected: status, onChange: setStatus, options: [
      { value: "open", label: "Open", color: "#3b82f6" }, { value: "won", label: "Won", color: "#10b981" }, { value: "lost", label: "Lost", color: "#ef4444" }] },
    { key: "owner", label: "Owner", icon: UserRound, selected: owner, onChange: setOwner, options: [{ value: "a", label: "Ada" }, { value: "b", label: "Ben" }] },
    { key: "city", label: "City", icon: MapPin, type: "text", value: city, onChange: setCity },
    { key: "date", label: "Date", type: "dates", ...dates, onChange: setDates },
    { key: "total", label: "Total", type: "numbers", ...total, onChange: setTotal },
  ];
  return <div className="w-80 rounded-card border border-border bg-card p-3">
    <div className="flex justify-end"><FilterMenu items={items} /></div>
    <FilterChips items={items} className="pt-2" />
  </div>;
}

const meta = { title: "Lists/FilterMenu", component: Example } satisfies Meta<typeof Example>;
export default meta;
export const Default: StoryObj<typeof meta> = {};
