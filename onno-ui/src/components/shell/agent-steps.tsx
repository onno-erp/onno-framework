import { useState, type ReactNode } from "react";
import { Check, MessageCircle, Unplug } from "lucide-react";
import { shortcutLabel } from "../../lib/keybindings";
import { cn } from "../../lib/utils";
import "./agent-steps.css";

export type StepState = "done" | "current" | "upcoming";

export interface AgentStep {
  title: string;
  text: string;
  state: StepState;
  /** What the step asks for, under its text. */
  children?: ReactNode;
}

/** ⌘C on a Mac, Ctrl C elsewhere, one entry per key. */
function keycaps(key: string) {
  const label = shortcutLabel({ key, mod: true });
  return label.includes("+") ? label.split("+") : [...label];
}

function Cursor({ x, y, className }: { x: number; y: number; className: string }) {
  return <g transform={`translate(${x} ${y})`}>
    <path className={cn("part fill-foreground stroke-background", className)} strokeWidth="1.5" strokeLinejoin="round"
      d="M0 0v15.5l4.2-3.8 2.8 6.3 3-1.3-2.8-6.2h5.6z" />
  </g>;
}

function Keys({ combo, x, y }: { combo: string[]; x: number; y: number }) {
  const widths = combo.map(key => 13 + key.length * 6);
  return <g transform={`translate(${x - (widths.reduce((sum, width) => sum + width, 0) + (combo.length - 1) * 4) / 2} ${y})`}>
    <g className="part part-keys">
      {combo.map((key, index) => {
        const left = widths.slice(0, index).reduce((sum, width) => sum + width + 4, 0);
        return <g key={key}>
          <rect x={left} width={widths[index]} height="20" rx="5" className="fill-background stroke-input" />
          <text x={left + widths[index] / 2} y="13.8" textAnchor="middle" fontSize="10.5" className="fill-foreground font-medium">{key}</text>
        </g>;
      })}
    </g>
  </g>;
}

/** A browser window running off the bottom edge, with its address bar. */
function Browser({ address, children }: { address: ReactNode; children: ReactNode }) {
  return <g className="part part-window">
    <rect x="20.5" y="20.5" width="199" height="160" rx="9" className="fill-background stroke-border" />
    {[32, 40, 48].map(cx => <circle key={cx} cx={cx} cy="34" r="2.5" className="fill-foreground/15" />)}
    <rect x="60" y="26" width="148" height="16" rx="5" className="fill-muted" />
    {address}
    <path d="M20.5 48.5h199" className="stroke-border" />
    {children}
  </g>;
}

const Bar = ({ x, y, width }: { x: number; y: number; width: number }) =>
  <rect x={x} y={y} width={width} height="5" rx="2.5" className="fill-foreground/10" />;

function Done({ x, y }: { x: number; y: number }) {
  return <g transform={`translate(${x} ${y})`}><g className="part part-result">
    <circle cx="8" cy="8" r="8" className="fill-success" />
    <Check x="3" y="3" width="10" height="10" strokeWidth={3} className="text-background" />
  </g></g>;
}

function Approve() {
  return <>
    <Browser address={<Bar x={68} y={31.5} width={58} />}>
      <circle cx="120" cy="70" r="12" className="fill-muted" />
      <MessageCircle x="113" y="63" width="14" height="14" className="text-foreground" />
      <Bar x={82} y={90} width={76} />
      <Bar x={94} y={99} width={52} />
      <rect x="62.5" y="115.5" width="54" height="19" rx="5.5" className="fill-background stroke-input" />
      <Bar x={78} y={122.5} width={23} />
      <g className="part part-press">
        <rect x="123" y="115" width="55" height="20" rx="6" className="fill-primary" />
        <rect x="139" y="122.5" width="23" height="5" rx="2.5" className="part part-before fill-primary-foreground" />
        <Check x="144" y="118.5" width="13" height="13" strokeWidth={3} className="part part-result text-primary-foreground" />
      </g>
    </Browser>
    <Cursor x={165} y={126} className="part-cursor-allow" />
  </>;
}

function Copy({ address }: { address: string }) {
  return <>
    <Browser address={<>
      <rect x="60" y="26" width="148" height="16" rx="5" className="fill-none stroke-ring" />
      <rect x="66" y="28.5" width="116" height="11" rx="2" className="part part-select fill-primary/20" />
      <text x="68" y="37" fontSize="8.5" textLength="112" lengthAdjust="spacingAndGlyphs" className="fill-foreground">{address}</text>
    </>}>
      <Unplug x="110" y="66" width="20" height="20" strokeWidth={1.75} className="text-muted-foreground" />
      <Bar x={82} y={94} width={76} />
      <Bar x={96} y={103} width={48} />
    </Browser>
    <Keys combo={keycaps("c")} x={120} y={122} />
    <Cursor x={184} y={35} className="part-cursor-address" />
  </>;
}

function Paste({ address }: { address: string }) {
  return <>
    <g className="part part-window">
      <rect x="32.5" y="30.5" width="175" height="78" rx="9" className="fill-background stroke-border" />
      <MessageCircle x="44" y="41" width="13" height="13" className="text-foreground" />
      <Bar x={63} y={45} width={58} />
      <rect x="44.5" y="66.5" width="151" height="26" rx="6" className="fill-muted stroke-ring" />
      <rect x="52" y="73" width="1" height="13" className="part part-before fill-foreground" />
      <text x="52" y="82.5" fontSize="8.5" textLength="112" lengthAdjust="spacingAndGlyphs" className="part part-paste fill-foreground">{address}</text>
      <Done x={172} y={71.5} />
    </g>
    <Keys combo={keycaps("v")} x={120} y={122} />
  </>;
}

/**
 * The three steps of connecting an assistant account side by side, each with a small looping
 * picture of what to do. The pictures play one after another, over the steps that are current, or
 * over all of them before the sign-in has started.
 */
export function AgentSteps({ steps, address }: { steps: [AgentStep, AgentStep, AgentStep]; address: string }) {
  const [turn, setTurn] = useState(0);
  const current = steps.flatMap((step, index) => step.state === "current" ? [index] : []);
  const started = steps.some(step => step.state !== "upcoming");
  const playable = started ? current : [0, 1, 2];
  const playing = playable.length ? playable[turn % playable.length] : -1;
  const scenes = [<Approve key="approve" />, <Copy key="copy" address={address} />, <Paste key="paste" address={address} />];

  return <ol className="-mx-6 grid grid-cols-3 divide-x divide-border border-y border-border">
    {steps.map((step, index) => <li key={index} data-state={step.state} aria-current={step.state === "current" ? "step" : undefined}
      className="flex min-w-0 flex-col p-4">
      <div className={cn("overflow-hidden rounded-field bg-muted transition-opacity duration-300",
        started && step.state === "upcoming" && "opacity-50")}>
        {/* A new key restarts the animation when the same step plays twice in a row. */}
        <svg key={playing === index ? turn : "rest"} viewBox="0 0 240 156" aria-hidden focusable="false" className="block w-full"
          data-agent-scene="" data-playing={playing === index ? "" : undefined}
          onAnimationEnd={event => { if (event.animationName === "agent-scene") setTurn(turn + 1); }}>
          {scenes[index]}
        </svg>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-full text-xs tabular-nums transition-colors",
          step.state === "done" ? "bg-success/15 text-success-text"
            : playing === index ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
          {step.state === "done" ? <Check className="size-3" /> : index + 1}
        </span>
        <h3 className="min-w-0 text-base font-medium text-foreground">{step.title}</h3>
      </div>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{step.text}</p>
      {step.children ? <div className="mt-3 space-y-2 text-sm">{step.children}</div> : null}
    </li>)}
  </ol>;
}
