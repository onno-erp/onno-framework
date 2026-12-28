import { useState } from "react";

/** A stable, illustrated jacket for each title until a bookseller supplies its cover. */
export function BookCover({ title, url, small = false }: { title: string; url?: string | null; small?: boolean }) {
  const [unavailable, setUnavailable] = useState<string>();
  const edition = Array.from(title).reduce((hash, c) => (hash * 73 + c.charCodeAt(0)) >>> 0, 0) % 6;
  return (
    <span className={`book-cover ${small ? "w-9" : "w-full"}`} data-edition={edition} aria-hidden="true">
      <span className={small ? "book-monogram" : "book-title"}>{small ? title.slice(0, 1) : title}</span>
      {url && unavailable !== url && (
        <img src={url} alt="" className="absolute inset-0 size-full object-cover" loading="lazy"
          onError={() => setUnavailable(url)} />
      )}
    </span>
  );
}
