import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import { EntityMap } from "@onno/ui";
import { mockApi } from "../../.storybook/msw";

/**
 * Records with coordinates on a map: point markers from `lat`/`lng` numeric fields, or shapes from
 * a GeoJSON field. Use it when where something is matters (customers, sites, deliveries). The
 * bookstore's Customers carry `latitude`/`longitude`. The default OpenFreeMap basemap loads
 * over the network and requires no API key.
 */
const meta = {
  title: "Widgets/EntityMap",
  component: EntityMap,
  args: {
    title: "Customers",
    entity: "Customers",
    lat: "latitude",
    lng: "longitude",
    label: (c) => `${c.description ?? ""}${c.city ? ` · ${c.city}` : ""}`,
  },
} satisfies Meta<typeof EntityMap>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CustomerLocations: Story = {};

/** No record has coordinates. */
export const Empty: Story = {
  beforeEach: mockApi(http.get("/api/list/catalogs/customers", () => HttpResponse.json({ rows: [], nextCursor: null, hasMore: false }))),
};
