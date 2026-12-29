/**
 * The frame every field shares (input, textarea, select, reference, date, time, search box): one fill,
 * one hover, one focus ring. `onno-field` also lets a line grid drop the frame of a resting cell.
 */
const frame =
  "onno-field rounded-field border border-input bg-muted text-sm outline-none transition-colors placeholder:text-muted-foreground hover:border-ring/40";

/** For a field that takes the focus itself. */
export const fieldFrameClass =
  `${frame} focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-expanded:border-ring disabled:cursor-not-allowed disabled:border-input disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive/40`;

/** For a frame around the element that takes the focus (date segments, a search box). */
export const fieldFrameWithinClass =
  `${frame} focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:border-input data-[disabled=true]:opacity-50 data-[invalid=true]:border-destructive data-[invalid=true]:focus-within:ring-destructive/40`;
