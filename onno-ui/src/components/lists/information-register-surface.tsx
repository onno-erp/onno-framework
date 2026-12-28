import { useState } from "react";
import type { ListRoute } from "../../lib/list-route";
import { useCustomizedList } from "../../lib/app-config";
import { useMessages } from "../../providers/messages-provider";
import { Input } from "../ui/input";
import { Segmented } from "../ui/segmented";
import { EntityListView, type ListDescriptor } from "./entity-list";

export type InformationRegisterDescriptor = { periodic: boolean; list: ListDescriptor };

function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** A read-only register list. Periodic registers also offer a route-persisted dated slice. */
export function InformationRegisterSurface({ register, route }: { register: InformationRegisterDescriptor; route?: ListRoute }) {
  const t = useMessages();
  const [localPath, setLocalPath] = useState(() => window.location.pathname + window.location.search);
  const path = route?.path ?? localPath;
  const params = new URLSearchParams(path.split("?")[1]);
  const [today] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  });
  const date = params.get("at");
  const at = date && calendarDate(date) ? date : today;
  const mode = register.periodic && params.get("mode") === "latest" && (date === null || calendarDate(date)) ? "latest" : "records";
  const changeSlice = (nextMode: string, nextDate: string) => {
    if (!calendarDate(nextDate)) return;
    const next = new URLSearchParams(params);
    next.delete("mode");
    next.delete("at");
    if (nextMode === "latest") {
      next.set("mode", "latest");
      next.set("at", nextDate);
    }
    const search = next.toString();
    const nextPath = path.split("?")[0] + (search ? `?${search}` : "");
    if (route) route.change(nextPath, false);
    else setLocalPath(nextPath);
  };
  const customized = useCustomizedList(register.list)!;
  const latest = register.periodic && mode === "latest";
  // In a slice, filtering the period would hide the last value in force. Resource/dimension
  // filters still apply to the selected values, after the latest record is selected.
  const list = latest ? { ...customized, filters: customized.filters?.filter(f => f.column !== "_period") } : customized;
  const controls = register.periodic ? (
    <div className="flex shrink-0 items-center gap-2 md:flex-wrap">
      <Segmented value={mode} onChange={value => changeSlice(value, at)} options={[
        { value: "records", label: t("register.records") },
        { value: "latest", label: t("register.latest") },
      ]} />
      {mode === "latest" ? <label className="flex items-center gap-2 text-sm">
        {t("register.date")}
        <Input type="date" aria-label={t("register.date")} value={at} onChange={e => changeSlice("latest", e.target.value)} className="w-40" />
      </label> : null}
    </div>
  ) : undefined;
  // PostgreSQL stores microseconds; extra nanoseconds round up into the following day.
  return <EntityListView key={register.list.name} list={list} headerExtra={controls} route={route}
    queryParams={latest ? { at: [`${at}T23:59:59.999999`] } : undefined} />;
}
