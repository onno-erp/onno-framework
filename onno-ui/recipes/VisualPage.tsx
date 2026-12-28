/**
 * Visual: the page of a thing people picture (a rack, a floor, a vehicle, a route). The drawing is
 * the page's main block and works as its control. What makes it good, in this order:
 *   1. it is recognisably the real object, with its proportions and structure, not a grid of squares;
 *   2. it fills the block's width at any size (one SVG `viewBox`), and scrolls on a phone;
 *   3. colour says whose or which (`seriesColor`), a dashed outline says "not final";
 *   4. the legend counts and filters; pointing at a part names it; selecting it shows its details.
 * Draw with tokens (`hsl(var(--border))`), so dark mode and the app's theme apply.
 */
import { useState, type KeyboardEvent } from "react";
import { Badge, Button, Facts, Figures, Item, ItemList, Page, Row, Section, Steps, Tabs, seriesColor } from "@onno/ui";
import { PackageCheck, PackagePlus } from "@onno/ui/icons";

type Pallet = { owner: number; height: number; goods: string; reserved?: boolean };
const OWNERS = ["Northside Build", "Harbour Works", "Lakeview Events"];
const BAYS = 9, LEVELS = 4, SLOTS = 3;
const GOODS = ["Bricks", "Cable drums", "Stage panels"];

/** Stored goods by place, e.g. "B4-2-1" (bay, level, slot). Replace with a query. */
const stored = new Map<string, Pallet>();
for (let bay = 1; bay <= BAYS; bay++) for (let level = 1; level <= LEVELS; level++) for (let slot = 1; slot <= SLOTS; slot++) {
  const n = bay * 7 + level * 5 + slot * 3;
  if (n % 4 === 0 || (level === LEVELS && bay > 5)) continue;
  const owner = Math.min(OWNERS.length - 1, Math.floor((bay - 1) / 3));
  stored.set(`B${bay}-${level}-${slot}`, { owner, height: 24 + (n % 3) * 8, goods: GOODS[owner], reserved: n % 9 === 0 });
}

const SLOT = 36, POST = 8, LEVEL = 62, BAY = SLOTS * SLOT + POST, TOP = 14, LEFT = 26;
const WIDTH = LEFT + BAYS * BAY + POST + 8, FLOOR = TOP + LEVELS * LEVEL;

function Rack({ selected, onSelect }: { selected: string | null; onSelect: (place: string) => void }) {
  const [owner, setOwner] = useState<number | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const at = hover ? stored.get(hover) : undefined;
  const places = Array.from({ length: BAYS * LEVELS * SLOTS }, (_, i) => ({ bay: Math.floor(i / (LEVELS * SLOTS)) + 1, level: Math.floor((i % (LEVELS * SLOTS)) / SLOTS) + 1, slot: (i % SLOTS) + 1 }));
  const key = (place: string) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(place); } };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {OWNERS.map((name, i) => (
          <Button key={name} size="sm" variant="outline" tooltip={false} aria-pressed={owner === i} className={owner === i ? "border-foreground" : ""} onClick={() => setOwner(owner === i ? null : i)}>
            <span className="size-2 rounded-pill" style={{ background: seriesColor(i + 1) }} />{name}
            <span className="tabular-nums text-muted-foreground">{[...stored.values()].filter((p) => p.owner === i).length}</span>
          </Button>
        ))}
        <p aria-live="polite" className="min-h-4 text-xs text-muted-foreground md:ml-auto">
          {hover ? <><span className="font-medium text-foreground">{hover}</span> · {at ? `${at.goods}, ${OWNERS[at.owner]}${at.reserved ? ", arriving" : ""}` : "free"}</> : "Dashed pallets are on their way"}
        </p>
      </div>
      <div className="overflow-x-auto overscroll-x-contain">
        <svg viewBox={`0 0 ${WIDTH} ${FLOOR + 28}`} className="block w-full" style={{ minWidth: 760 }} role="group" aria-label="Rack B, front view">
          {places.map(({ bay, level, slot }) => {
            const place = `B${bay}-${level}-${slot}`;
            const pallet = stored.get(place);
            const x = LEFT + (bay - 1) * BAY + POST + (slot - 1) * SLOT, shelf = FLOOR - (level - 1) * LEVEL;
            const color = pallet ? seriesColor(pallet.owner + 1) : "transparent";
            return (
              <g key={place} role="button" tabIndex={0} aria-pressed={selected === place} aria-label={`Place ${place}, ${pallet ? `${pallet.goods}, ${OWNERS[pallet.owner]}` : "free"}`}
                onClick={() => onSelect(place)} onKeyDown={key(place)} onPointerEnter={() => setHover(place)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(place)} onBlur={() => setHover(null)}
                className="group cursor-pointer outline-none transition-opacity" opacity={owner !== null && pallet?.owner !== owner ? 0.15 : 1}>
                <rect x={x} y={shelf - LEVEL + 8} width={SLOT} height={LEVEL - 10} rx={4} className={selected === place ? "fill-primary/15" : "fill-transparent group-hover:fill-muted group-focus-visible:fill-muted"} />
                {pallet ? <>
                  <rect x={x + 4} y={shelf - 9 - pallet.height} width={SLOT - 8} height={pallet.height} rx={3} fill={pallet.reserved ? seriesColor(pallet.owner + 1, 0.15) : color} stroke={color} strokeDasharray={pallet.reserved ? "3 2" : undefined} />
                  {pallet.reserved ? null : <path d={`M${x + SLOT / 2} ${shelf - 9 - pallet.height} v${pallet.height}`} stroke="hsl(var(--card))" strokeOpacity={0.45} strokeWidth={3} />}
                  <path d={`M${x + 3} ${shelf - 7} h${SLOT - 6} M${x + 6} ${shelf - 4} h5 M${x + SLOT - 11} ${shelf - 4} h5`} stroke="hsl(var(--muted-foreground))" strokeWidth={2} />
                </> : null}
              </g>
            );
          })}
          {/* The rack itself: beams, posts with feet, the floor, and the names people use on site. */}
          <g aria-hidden="true" className="pointer-events-none">
            {Array.from({ length: LEVELS }, (_, i) => <g key={i}>
              <rect x={LEFT} y={FLOOR - i * LEVEL - 1} width={BAYS * BAY + POST} height={4} className="fill-border" />
              <text x={LEFT - 12} y={FLOOR - i * LEVEL - LEVEL / 2 + 6} textAnchor="middle" className="fill-muted-foreground text-xs">{i + 1}</text>
            </g>)}
            {Array.from({ length: BAYS + 1 }, (_, i) => <g key={i}>
              <rect x={LEFT + i * BAY + 1} y={TOP - 6} width={POST - 2} height={FLOOR - TOP + 10} rx={1} className="fill-muted-foreground/60" />
              <rect x={LEFT + i * BAY - 2} y={FLOOR + 3} width={POST + 4} height={3} rx={1} className="fill-muted-foreground/60" />
              {i < BAYS ? <text x={LEFT + i * BAY + BAY / 2 + POST / 2} y={FLOOR + 23} textAnchor="middle" className="fill-muted-foreground text-xs">Bay {i + 1}</text> : null}
            </g>)}
            <path d={`M0 ${FLOOR + 6} H${WIDTH}`} className="stroke-border" />
          </g>
        </svg>
      </div>
    </div>
  );
}

const MOVES = [
  { id: "1", title: "Cable drums to B5-1-2", detail: "Harbour Works, today at 08:20" },
  { id: "2", title: "Bricks out of B1-2-1", detail: "Northside Build, yesterday at 16:05" },
];
const total = BAYS * LEVELS * SLOTS;
const arriving = [...stored.values()].filter((p) => p.reserved).length;

export function VisualPage() {
  const [tab, setTab] = useState<"rack" | "moves">("rack");
  const [selected, setSelected] = useState<string | null>("B2-2-1");
  const pallet = selected ? stored.get(selected) : undefined;
  return (
    <Page title="Rack B" status={<Badge tone="success">In use</Badge>} subtitle="Hall 2, dry goods, up to 900 kg a place"
      actions={<Button size="sm" tooltip="Pick a free place for a pallet"><PackagePlus />Store a pallet</Button>}
      tabs={<Tabs value={tab} onChange={setTab} items={[{ value: "rack", label: "Rack" }, { value: "moves", label: "Moves", count: MOVES.length }]} />}>
      {tab === "moves" ? (
        <Section flush><ItemList>{MOVES.map((m) => <Item key={m.id} icon={PackageCheck} title={m.title} description={m.detail} />)}</ItemList></Section>
      ) : <>
        <Section>
          <div className="flex flex-col gap-6">
            <Figures items={[
              { label: "Free places", value: total - stored.size, note: `of ${total}`, tone: "success" },
              { label: "Stored", value: stored.size - arriving, note: "3 customers" },
              { label: "Arriving", value: arriving, note: "places held", tone: "warning" },
              { label: "Next check", value: "16 May", note: "every 30 days" },
            ]} />
            <Steps label="Inspection" current="passed" steps={[{ value: "planned", label: "Planned" }, { value: "running", label: "Inspecting" }, { value: "passed", label: "Passed" }, { value: "due", label: "Next one due" }]} />
          </div>
        </Section>
        <Row widths={[3, 1]}>
          <Section title="Places"><Rack selected={selected} onSelect={setSelected} /></Section>
          <Section title={selected ? `Place ${selected}` : "Place"}>
            <Facts columns={1} items={[{ label: "Goods", value: pallet?.goods ?? "Free" }, { label: "Customer", value: pallet ? OWNERS[pallet.owner] : null }, { label: "State", value: pallet ? (pallet.reserved ? "Arriving" : "Stored") : "Ready to use" }]} />
          </Section>
        </Row>
      </>}
    </Page>
  );
}
