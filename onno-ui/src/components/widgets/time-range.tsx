import { useEffect } from "react";
import { useLocation } from "react-router";
import { presetsFromConfig } from "../../lib/time-range";
import { useTimeRange } from "../../providers/time-range-provider";
import { useMessages } from "../../providers/messages-provider";
import { TimeRangeFacet } from "../lists/date-range-facet";
import { Boundary } from "../pages/boundary";

/** The page-wide time-range picker every stat and chart on the page follows. */
export interface TimeRangeProps {
  /** Names the picker's error boundary; the picker renders no visible title. */
  title?: string;
  /** Accepted for parity with the other widgets; the picker renders no hint. */
  hint?: string;
  /** Duration ids offered, e.g. `["15m", "1h", "24h", "7d", "30d", "all"]` (any `<n><unit>`, plus `"all"`). */
  presets?: string[];
  /** The preset selected until the viewer picks another, e.g. `"30d"`. */
  default?: string;
  /** Key the viewer's choice is saved under (default: the page route); pages sharing an id share it. */
  id?: string;
}

/**
 * The shared dashboard time picker: the {@link TimeRangeFacet} chip — the same filter-chip family
 * as the list toolbar — right-aligned. Authors tune it per dashboard with `presets` and `default`;
 * the viewer's choice is saved per `id`, defaulting to the page route.
 */
export function TimeRange(props: TimeRangeProps) {
  const t = useMessages();
  return (
    <Boundary label={props.title || t("timeRange.dateRange")}>
      <TimeRangeBody {...props} />
    </Boundary>
  );
}

function TimeRangeBody({ presets: presetIds, default: defaultId, id }: TimeRangeProps) {
  const t = useMessages();
  const {
    range,
    granularity,
    resolvedGranularity,
    presets,
    setGranularity,
    setPreset,
    setAbsolute,
    configure,
  } = useTimeRange();
  // A joined key so a fresh-but-equal array each render doesn't reconfigure the provider.
  const presetsCsv = presetIds?.length ? presetIds.join(",") : undefined;
  const { pathname } = useLocation();
  const scope = id || pathname;
  useEffect(() => {
    configure({ presets: presetsFromConfig(presetsCsv), defaultRangeId: defaultId, scope });
  }, [configure, presetsCsv, defaultId, scope]);
  return (
    <div className="flex items-center justify-end">
      <TimeRangeFacet
        label={t("timeRange.dateRange")}
        presets={presets}
        range={range}
        granularity={granularity}
        resolvedGranularity={resolvedGranularity}
        onGranularity={setGranularity}
        onPreset={setPreset}
        onAbsolute={setAbsolute}
      />
    </div>
  );
}
