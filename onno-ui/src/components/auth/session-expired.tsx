import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useMessages } from "../../providers/messages-provider";
import { DefaultLogin, SignInOverWorkspace, useLoginMethods, type LoginPageProps } from "./sign-in";

/**
 * The login page over a workspace whose session expired while a form held unsaved edits. A native
 * modal dialog, because the browser then puts it above everything — open dialogs, menus and toasts
 * included — and makes the rest of the page unreachable by pointer, keyboard and screen reader. It is
 * opaque: the records behind it belong to a session that is over.
 */
export function SessionExpired({ component: Page = DefaultLogin }: { component?: ComponentType<LoginPageProps> }) {
  const t = useMessages();
  const { data: methods } = useLoginMethods();
  const [ssoTab, setSsoTab] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const overWorkspace = useMemo(() => ({ onSsoTab: () => setSsoTab(true) }), []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const returnTo = document.activeElement;
    const show = () => { if (!element.open) element.showModal(); };
    show();
    // Browsers let a second Escape close a dialog even when `cancel` is refused.
    element.addEventListener("close", show);
    return () => {
      element.removeEventListener("close", show);
      element.close();
      if (returnTo instanceof HTMLElement) returnTo.focus();
    };
  }, []);

  // The form arrives after the dialog opened, which left the focus on the dialog itself.
  useEffect(() => {
    const element = dialog.current;
    if (!methods || !element || document.activeElement !== element) return;
    element.querySelector<HTMLElement>("input, button")?.focus();
  }, [methods]);

  return (
    <dialog
      ref={dialog}
      aria-label={t("session.expired")}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto border-0 bg-canvas p-0 text-foreground outline-none"
      onCancel={(event) => event.preventDefault()}
      // The workspace's shortcuts listen on the window; none may act behind this.
      onKeyDown={(event) => event.stopPropagation()}
    >
      <SignInOverWorkspace.Provider value={overWorkspace}>
        <Page methods={methods ?? null} from="/" error={t(ssoTab ? "session.ssoTab" : "session.expired")} />
      </SignInOverWorkspace.Provider>
    </dialog>
  );
}
