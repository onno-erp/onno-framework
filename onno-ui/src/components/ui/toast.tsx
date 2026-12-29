import * as React from "react";
import {
  CircleCheck,
  CircleX,
  Info,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { useViewport } from "../../lib/viewport";

type ToastKind = "default" | "success" | "info" | "warning" | "error" | "loading";

type ToastButton = {
  label: React.ReactNode;
  onClick?: () => void;
};

export type ToastOptions = {
  id?: string | number;
  description?: React.ReactNode;
  /** Milliseconds on screen; `Infinity` keeps it until it is dismissed. Omitted: the app's `toasts.duration`. */
  duration?: number;
  action?: ToastButton;
  cancel?: ToastButton;
  /** In place of the kind's icon; `false` or `null` shows none. */
  icon?: React.ReactNode;
};

export type ToastPosition =
  | "top-left" | "top-center" | "top-right"
  | "bottom-left" | "bottom-center" | "bottom-right";

export type ToastLayout = {
  /** The screen edge toasts enter from and stack at. A phone uses its full width, so only top/bottom counts. */
  position?: ToastPosition;
  /** `comfortable`: a large surface with an icon well. `compact`: as tall as its text. */
  density?: "comfortable" | "compact";
  /** Milliseconds a toast stays when it sets no `duration` of its own. */
  duration?: number;
  /** How many show at once; the oldest give way. */
  limit?: number;
};

/** How the app shows toasts. `mobile` overrides on phones; what it omits follows the settings beside it. */
export type ToastSettings = ToastLayout & { mobile?: ToastLayout };

const DEFAULTS = { position: "bottom-right", density: "comfortable", duration: 5_500, limit: 5 } as const;
const MOBILE_DEFAULTS = { ...DEFAULTS, density: "compact", limit: 3 } as const;

function layoutFor(settings: ToastSettings, mobile: boolean): Required<ToastLayout> {
  const own = mobile ? settings.mobile : undefined;
  const base = mobile ? MOBILE_DEFAULTS : DEFAULTS;
  return {
    position: own?.position ?? settings.position ?? base.position,
    density: own?.density ?? settings.density ?? base.density,
    duration: own?.duration ?? settings.duration ?? base.duration,
    limit: own?.limit ?? settings.limit ?? base.limit,
  };
}

type ToastData = {
  icon?: React.ReactNode;
  cancel?: ToastButton;
};

const toastManager = ToastPrimitive.createToastManager<ToastData>();

function timeoutOf(duration: number | undefined): number | undefined {
  if (duration === Number.POSITIVE_INFINITY) return 0;
  return duration;
}

function publish(kind: ToastKind, title: React.ReactNode, options: ToastOptions = {}): string {
  return toastManager.add({
    id: options.id === undefined ? undefined : String(options.id),
    title,
    type: kind,
    description: options.description,
    timeout: timeoutOf(options.duration),
    priority: kind === "error" ? "high" : "low",
    actionProps: options.action
      ? {
          children: options.action.label,
          onClick: options.action.onClick,
        }
      : undefined,
    data: { cancel: options.cancel, icon: options.icon },
  });
}

type ToastApi = {
  (title: React.ReactNode, options?: ToastOptions): string;
  success(title: React.ReactNode, options?: ToastOptions): string;
  info(title: React.ReactNode, options?: ToastOptions): string;
  warning(title: React.ReactNode, options?: ToastOptions): string;
  error(title: React.ReactNode, options?: ToastOptions): string;
  loading(title: React.ReactNode, options?: ToastOptions): string;
  dismiss(id?: string | number): void;
};

export const toast: ToastApi = Object.assign(
  (title: React.ReactNode, options?: ToastOptions) => publish("default", title, options),
  {
    success: (title: React.ReactNode, options?: ToastOptions) => publish("success", title, options),
    info: (title: React.ReactNode, options?: ToastOptions) => publish("info", title, options),
    warning: (title: React.ReactNode, options?: ToastOptions) => publish("warning", title, options),
    error: (title: React.ReactNode, options?: ToastOptions) => publish("error", title, options),
    loading: (title: React.ReactNode, options?: ToastOptions) => publish("loading", title, options),
    dismiss: (id?: string | number) => toastManager.close(id === undefined ? undefined : String(id)),
  }
);

function ToastIcon({ type }: { type?: string }) {
  switch (type) {
    case "success":
      return <CircleCheck />;
    case "warning":
      return <TriangleAlert />;
    case "error":
      return <CircleX />;
    case "loading":
      return <LoaderCircle className="onno-toast__spinner" />;
    default:
      return <Info />;
  }
}

type SwipeDirection = "up" | "down" | "left" | "right";

/** Towards the nearest edges: a swipe pushes the toast off the screen, never across it. */
function swipeDirections(side: string, align: string, mobile: boolean): SwipeDirection[] {
  const vertical = side === "top" ? "up" : "down";
  if (mobile) return ["left", "right", vertical];
  return align === "center" ? [vertical] : [align as "left" | "right", vertical];
}

/**
 * Publishes how much of the page the on-screen keyboard covers as `--onno-toast-keyboard`: it does
 * not move `position: fixed`, so a failed save would otherwise report itself underneath it.
 */
function useKeyboardInset() {
  React.useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { style } = document.documentElement;
    const measure = () => {
      // Pinch zoom shrinks the visual viewport too, and is no keyboard.
      const covered = viewport.scale > 1.01 ? 0 : window.innerHeight - viewport.height - viewport.offsetTop;
      style.setProperty("--onno-toast-keyboard", `${Math.max(0, Math.round(covered))}px`);
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
      style.removeProperty("--onno-toast-keyboard");
    };
  }, []);
}

function ToastList({ swipe }: { swipe: SwipeDirection[] }) {
  const { toasts } = ToastPrimitive.useToastManager<ToastData>();

  return toasts.map((item) => (
    <ToastPrimitive.Root
      key={item.id}
      toast={item}
      swipeDirection={swipe}
      className="onno-toast"
    >
      <ToastPrimitive.Content className="onno-toast__content">
        {item.data?.icon === false || item.data?.icon === null ? null : (
          <span className="onno-toast__icon" aria-hidden="true">
            {item.data?.icon ?? <ToastIcon type={item.type} />}
          </span>
        )}
        <div className="onno-toast__copy">
          <ToastPrimitive.Title className="onno-toast__title" />
          {item.description ? (
            <ToastPrimitive.Description
              className="onno-toast__description"
              render={<div />}
            />
          ) : null}
        </div>
        {item.actionProps || item.data?.cancel ? (
          <div className="onno-toast__actions">
            {item.actionProps ? (
              <ToastPrimitive.Action className="onno-toast__action" />
            ) : null}
            {item.data?.cancel ? (
              <ToastPrimitive.Close
                className="onno-toast__cancel"
                onClick={item.data.cancel.onClick}
              >
                {item.data.cancel.label}
              </ToastPrimitive.Close>
            ) : null}
          </div>
        ) : null}
      </ToastPrimitive.Content>
    </ToastPrimitive.Root>
  ));
}

/**
 * Canonical shadcn-style toast host backed by Base UI. Base UI owns the manager, accessibility,
 * focus, swipe dismissal, stack geometry, and transition state; onno only supplies the renderer.
 * `settings` is the app's `defineApp({ toasts })`.
 */
export function Toaster({ settings = {} }: { settings?: ToastSettings }) {
  const mobile = useViewport() === "mobile";
  const { position, density, duration, limit } = layoutFor(settings, mobile);
  const [side, align] = position.split("-") as [string, string];
  useKeyboardInset();
  return (
    <ToastPrimitive.Provider toastManager={toastManager} timeout={timeoutOf(duration)} limit={limit}>
      <ToastPrimitive.Portal>
        <ToastPrimitive.Viewport className="onno-toaster"
          data-side={side} data-align={mobile ? "center" : align} data-density={density}>
          <ToastList swipe={swipeDirections(side, align, mobile)} />
        </ToastPrimitive.Viewport>
      </ToastPrimitive.Portal>
    </ToastPrimitive.Provider>
  );
}
