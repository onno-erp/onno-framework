import { ReadOnlyContext } from "@/lib/read-only";
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EntityTags } from "../src/components/entities/entity-tags";
import { liveEvents } from "./live-events";
import { queryClient } from "@/lib/query";
afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); });
it("keeps an owner update when another record is created in the same burst", async () => {
  const emit = liveEvents();
  let name = "Old";
  const fetcher = vi.fn(async () => new Response(JSON.stringify([{ id: "vip", name, color: "#888" }])));
  vi.stubGlobal("fetch", fetcher);
  render(<EntityTags kind="catalogs" name="Customers" id="record" />);
  await screen.findByText("Old");
  fetcher.mockClear();
  name = "New";
  act(() => {
    emit({ type: "updated", entityType: "catalog", entityName: "Customers", id: "record" });
    emit({ type: "created", entityType: "catalog", entityName: "Customers", id: "other" });
  });
  expect(await screen.findByText("New")).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("follows the owner record and the shared tag library, ignoring unrelated assignments", async () => {
  const emit = liveEvents();
  const fetcher = vi.fn(async () => new Response(JSON.stringify([{ id: "vip", name: "VIP", color: "#888" }])));
  vi.stubGlobal("fetch", fetcher);
  render(<EntityTags kind="catalogs" name="Customers" id="record" />);
  expect(await screen.findByText("VIP")).toBeTruthy();
  fetcher.mockClear();
  const event = { type: "updated", entityName: "customers", id: "record" };
  await act(async () => {
    emit({ ...event, entityType: "comment" });
    emit({ ...event, entityType: "tag", id: "other" });
    emit({ ...event, entityType: "catalog", entityName: "Other" });
    await new Promise(resolve => setTimeout(resolve, 150));
  });
  expect(fetcher).not.toHaveBeenCalled();
  act(() => emit({ ...event, entityType: "catalog" }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  await act(async () => emit({ ...event, entityType: "tag", id: undefined }));
  expect(fetcher).toHaveBeenCalledTimes(4);
  await act(async () => emit({ ...event, entityType: "tag", entityName: "CustomerTags", id: "vip" }));
  expect(fetcher).toHaveBeenCalledTimes(6);
});
it("shows real tag chips and removes only the selected assignment", async () => {
  let assigned = [{ id: "vip", name: "VIP", color: "#8b78ff" }];
  const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === "DELETE") { assigned = []; return new Response(null, {status:204}); }
    return new Response(JSON.stringify(url.endsWith("/record") ? assigned : [{ id:"vip",name:"VIP",color:"#8b78ff" }]));
  });
  vi.stubGlobal("fetch", fetcher);
  render(<EntityTags kind="catalogs" name="Customers" id="record" />);
  fireEvent.click(await screen.findByRole("button", {name:"Remove tag VIP"}));
  await waitFor(() => expect(screen.queryByText("VIP")).toBeNull());
  expect(fetcher).toHaveBeenCalledWith("/api/tags/catalogs/Customers/record/vip", expect.objectContaining({method:"DELETE"}));
});
it("read-only records have no tag editing controls", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([{ id:"vip", name:"VIP", color:"#8b78ff" }]))));
  render(<EntityTags kind="catalogs" name="Customers" id="record" readOnly />);
  expect(await screen.findByText("VIP")).toBeTruthy();
  expect(screen.queryByRole("button", {name:"Add tag"})).toBeNull();
  expect(screen.queryByRole("button", {name:"Remove tag VIP"})).toBeNull();
});
it("creates a typed tag inline and assigns it to the record", async () => {
  const fetcher = vi.fn(async (_url: string, options?: RequestInit) =>
    new Response(JSON.stringify(options?.method === "POST" ? { id:"new", name:"New tag", color:"#8B78FF" } : [])));
  vi.stubGlobal("fetch", fetcher);
  render(<EntityTags kind="catalogs" name="Customers" id="record" />);
  fireEvent.click(screen.getByRole("button", {name:"Add tag"}));
  fireEvent.change(await screen.findByRole("textbox", {name:"Search or create tags"}), {target:{value:"New tag"}});
  fireEvent.click(await screen.findByRole("button", {name:/Create .New tag./}));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/tags/catalogs/Customers/record/new", expect.objectContaining({method:"POST"})));
  expect(fetcher).toHaveBeenCalledWith("/api/tags/catalogs/Customers", expect.objectContaining({method:"POST"}));
});
it("toggles tags directly from a checked submenu item", async () => {
  const { EntityTagMenu } = await import("../src/components/entities/entity-tags");
  const tag={id:"vip",name:"VIP",color:"#8b78ff"};
  let selected: typeof tag[]=[];
  vi.stubGlobal("fetch",vi.fn(async (url:string,options?:RequestInit) => {
    if(options?.method==="POST") {selected=[tag];return new Response(null,{status:204});}
    if(options?.method==="DELETE") {selected=[];return new Response(null,{status:204});}
    return new Response(JSON.stringify(url.endsWith("/record")?selected:[tag]));
  }));
  render(<EntityTagMenu kind="catalogs" name="Customers" id="record" />);
  const item=await screen.findByRole("menuitemcheckbox",{name:"VIP"});
  expect(item.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(item);
  await waitFor(()=>expect(item.getAttribute("aria-checked")).toBe("true"));
  await waitFor(()=>expect((item as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(item);
  await waitFor(()=>expect(item.getAttribute("aria-checked")).toBe("false"));
});

it("global read-only overrides a writable tag widget", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([{ id:"vip", name:"VIP", color:"#8b78ff" }]))));
  render(<ReadOnlyContext.Provider value={true}>
    <EntityTags kind="catalogs" name="Customers" id="record" readOnly={false} />
  </ReadOnlyContext.Provider>);
  expect(await screen.findByText("VIP")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
