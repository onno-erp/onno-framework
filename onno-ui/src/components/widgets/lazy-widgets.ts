import { lazyComponent } from "../../lib/lazy-component";

export const Chart = lazyComponent(async () => ({ default: (await import("./chart")).Chart }), "Chart");
export const Calendar = lazyComponent(async () => ({ default: (await import("./calendar")).Calendar }), "Calendar");
export const Kanban = lazyComponent(async () => ({ default: (await import("./kanban")).Kanban }), "Kanban");
export const EntityMap = lazyComponent(async () => ({ default: (await import("../maps/entity-map")).EntityMap }), "Map");
export const Gauge = lazyComponent(async () => ({ default: (await import("./gauge")).Gauge }), "Gauge");
