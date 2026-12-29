/** Up to two initials of a person or record name ("Ada Lovelace" is "AL"); "?" when there is no name. */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  // Array.from keeps a surrogate pair (an emoji) whole.
  const letter = (part: string) => Array.from(part)[0] ?? "";
  return (letter(parts[0]) + (parts.length > 1 ? letter(parts[parts.length - 1]) : "")).toLocaleUpperCase();
}
