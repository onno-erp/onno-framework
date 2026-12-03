import { Suspense, lazy, type ComponentType } from "react";
import { Circle, type LucideIcon } from "lucide-react";

/**
 * Internal renderer for imported Lucide components and the shell's existing named defaults.
 * The public app API accepts components; name lookup is kept inside the framework renderer.
 */
export type IconComponent = Pick<LucideIcon, "$$typeof">;
export type IconSource = string | IconComponent;

type LucideProps = { color?: string; size?: number | string; strokeWidth?: number | string; className?: string };
type IconLoader = () => Promise<{ default: ComponentType<LucideProps> }>;

// Defer the full name-to-import registry too: the initial bundle needs neither its thousands of
// entries nor icon implementations. Directly supplied icon components skip this path entirely.
const lazyCache = new Map<string, ComponentType<LucideProps>>();

function lucideFor(name: string): ComponentType<LucideProps> {
  let Component = lazyCache.get(name);
  if (!Component) {
    Component = lazy(async () => {
      try {
        const { default: imports } = await import("lucide-react/dynamicIconImports");
        const loader = Object.prototype.hasOwnProperty.call(imports, name)
          ? (imports as unknown as Record<string, IconLoader>)[name]
          : undefined;
        return loader ? await loader() : { default: Circle };
      } catch (error) {
        // A parent widget's retry must not encounter this same rejected lazy icon again.
        lazyCache.delete(name);
        throw error;
      }
    });
    lazyCache.set(name, Component);
  }
  return Component;
}

export interface IconProps {
  /** Internal named defaults or a resolved component. Public consumers use `icon`. */
  name?: IconSource;
  icon?: IconSource;
  /** Pixel size (width and height). Default 16. */
  size?: number;
  color?: string;
  strokeWidth?: number;
  className?: string;
}

/**
 * Renders a lucide icon by its kebab-case `name`. Unknown names fall back to a circle so an icon is
 * never blank, and while the icon loads a same-size spacer keeps the layout from shifting.
 */
export function Icon({ name, icon, size = 16, color, strokeWidth, className }: IconProps) {
  name = icon ?? name ?? "circle";
  const Component = typeof name === "string" ? lucideFor(name) : name as LucideIcon;
  const props = { color, size, strokeWidth, className };
  if (!Component) return <Circle {...props} />;
  return (
    <Suspense fallback={<span className={className} style={{ display: "inline-block", width: size, height: size }} />}>
      <Component {...props} />
    </Suspense>
  );
}
