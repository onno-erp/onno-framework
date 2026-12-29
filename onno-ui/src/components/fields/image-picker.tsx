import { useMessages } from "../../providers/messages-provider";
import type { Translate } from "../../lib/messages";
import { useRef, useState } from "react";
import { toast } from "../ui/toast";
import { Spinner } from "../ui/spinner";
import { ImagePlus, Trash2, Upload, X } from "lucide-react";
import { isSessionLapse, uploadMedia, type MediaOwner } from "../../lib/api";
import { looksLikeImageUrl } from "../../lib/cell-format";
import { cn } from "../../lib/utils";

/**
 * An image input for an attribute whose field hint sets {@code .widget("image")} (or
 * {@code "avatar"} for a small round variant). The chosen file is streamed to {@code POST /api/media}
 * (see MediaController) and only the returned reference URL is stored in the attribute — so a plain
 * String column holds it, no base64-sized TEXT needed.
 */

// Client-side guard mirroring the server's onno.media.max-file-size default (10 MB). The server
// validates authoritatively; this just gives instant feedback before the upload starts.
const MAX_BYTES = 10 * 1024 * 1024;

// Stream one image file to object storage and return its stored URL, or null on rejection.
async function uploadImage(file: File, owner: MediaOwner, t: Translate): Promise<string | null> {
  if (!file.type.startsWith("image/")) {
    toast.error(t("upload.notImage", { name: file.name }));
    return null;
  }
  if (file.size > MAX_BYTES) {
    toast.error(t("upload.tooLarge", { name: file.name, max: MAX_BYTES / 1024 / 1024 }));
    return null;
  }
  try {
    const stored = await uploadMedia(file, owner);
    return stored.url;
  } catch (error) {
    // A lapsed session is left to the auth recovery.
    if (!isSessionLapse(error)) toast.error(t("upload.failed", { name: file.name }));
    return null;
  }
}

export function ImagePicker({
  value,
  onChange,
  owner,
  variant = "image",
  disabled = false,
}: {
  owner: MediaOwner;
  value?: string;
  onChange: (val: string) => void;
  variant?: "image" | "avatar";
  disabled?: boolean;
}) {
  const t = useMessages();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const avatar = variant === "avatar";
  const hasImage = typeof value === "string" && looksLikeImageUrl(value);

  const accept = async (file: File | undefined | null) => {
    if (disabled || !file || busy) return;
    setBusy(true);
    try {
      const url = await uploadImage(file, owner, t);
      if (url) onChange(url);
    } finally {
      setBusy(false);
    }
  };

  const openPicker = () => {
    if (!disabled && !busy) inputRef.current?.click();
  };

  return (
    <div className="grid gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        disabled={disabled}
        className="hidden"
        onChange={(e) => {
          void accept(e.target.files?.[0]);
          e.target.value = ""; // allow re-picking the same file
        }}
      />
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        onClick={openPicker}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openPicker();
          }
        }}
        onDragOver={(e) => {
          if (disabled) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={(e) => {
          if (disabled) return;
          e.preventDefault();
          setDragging(false);
          void accept(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          "relative flex items-center justify-center overflow-hidden border border-dashed border-border bg-muted/30 text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-muted/60",
          dragging && "border-primary bg-primary/10 text-foreground",
          busy && "pointer-events-none opacity-70",
          avatar ? "size-28 rounded-full" : "h-44 w-full rounded-card"
        )}
      >
        {hasImage ? (
          <img src={value} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-1.5 px-3 text-center">
            {busy ? (
              <Spinner className="size-6" />
            ) : (
              <ImagePlus className="size-6" aria-hidden="true" />
            )}
            <span className="text-xs">
              {busy ? t("upload.progress") : avatar ? t("upload.photo") : t("upload.image")}
            </span>
          </div>
        )}
        {hasImage && busy ? (
          <div className="absolute inset-0 grid place-items-center bg-background/60">
            <Spinner className="size-6" />
          </div>
        ) : null}
      </div>
      {hasImage ? (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={openPicker}
            disabled={disabled || busy}
            className="inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <Upload className="size-3.5" aria-hidden="true" />
            {t("upload.replace")}
          </button>
          <button
            type="button"
            onClick={() => onChange("")}
            disabled={disabled || busy}
            className="inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-destructive disabled:opacity-50"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            {t("upload.remove")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

// Several stored-media URLs are newline-joined in one String attribute.
const GALLERY_SEP = "\n";

/**
 * A multi-image picker for an attribute whose field hint sets {@code .widget("images")} (or
 * {@code "gallery"}). Drop several files at once or click Add; each is streamed to
 * {@code POST /api/media} and stored as a reference URL, newline-joined. Thumbnails show in a grid;
 * hover a thumbnail to remove it.
 */
export function GalleryPicker({
  value,
  onChange,
  owner,
  disabled = false,
}: {
  owner: MediaOwner;
  value?: string;
  onChange: (val: string) => void;
  disabled?: boolean;
}) {
  const t = useMessages();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(0);
  const urls = (value ?? "")
    .split(GALLERY_SEP)
    .map((s) => s.trim())
    .filter((url) => !!url && looksLikeImageUrl(url));
  // The gallery as it is now, not as it was when an upload started: a second drop or a removal
  // during an upload must survive the first batch's append.
  const latest = useRef(urls);
  latest.current = urls;

  const addFiles = async (files: FileList | File[] | null | undefined) => {
    if (disabled || !files) return;
    const list = Array.from(files);
    setUploading((n) => n + list.length);
    const accepted: string[] = [];
    try {
      // Upload concurrently, then append in selection order so the gallery keeps a stable order.
      const results = await Promise.all(list.map((file) => uploadImage(file, owner, t)));
      for (const url of results) {
        if (url) accepted.push(url);
      }
    } finally {
      setUploading((n) => Math.max(0, n - list.length));
    }
    if (accepted.length) {
      const next = [...latest.current, ...accepted];
      latest.current = next;
      onChange(next.join(GALLERY_SEP));
    }
  };

  const removeAt = (idx: number) => {
    if (!disabled) onChange(urls.filter((_, i) => i !== idx).join(GALLERY_SEP));
  };

  return (
    <div
      aria-disabled={disabled || undefined}
      className={cn("grid gap-2", disabled && "opacity-60")}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        if (disabled) return;
        e.preventDefault();
        setDragging(false);
        void addFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={disabled}
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <div
        className={cn(
          "grid grid-cols-3 gap-2 rounded-card sm:grid-cols-4",
          dragging && "ring-2 ring-primary"
        )}
      >
        {urls.map((url, idx) => (
          <div
            key={idx}
            className="group relative aspect-square overflow-hidden rounded-card border border-border"
          >
            <img src={url} alt="" className="h-full w-full object-cover" />
            <button
              type="button"
              disabled={disabled}
              aria-label={t("upload.removeImage", { index: idx + 1 })}
              onClick={() => removeAt(idx)}
              className="absolute right-1 top-1 grid size-6 place-items-center rounded-control bg-black/60 text-white outline-none transition-opacity hover:bg-black/80 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100 disabled:hidden"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}
        {Array.from({ length: uploading }).map((_, i) => (
          <div
            key={`uploading-${i}`}
            className="grid aspect-square place-items-center rounded-control border border-dashed border-border bg-muted/30 text-muted-foreground"
          >
            <Spinner className="size-5" />
          </div>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className={cn(
            "flex aspect-square flex-col items-center justify-center gap-1 rounded-control border border-dashed border-border bg-muted/30 text-muted-foreground transition-colors hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-50",
            dragging && "border-primary bg-primary/10 text-foreground"
          )}
        >
          <ImagePlus className="size-5" aria-hidden="true" />
          <span className="text-[11px]">{t("action.add")}</span>
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        {urls.length
          ? t("upload.images", { count: urls.length })
          : t("upload.dropImages")}
      </p>
    </div>
  );
}
