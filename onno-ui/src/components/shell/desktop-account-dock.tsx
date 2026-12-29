import { ExtensionSlot } from "../../lib/ui-extensions";
import { ChevronsUpDown, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import { ContextMenuCheckboxItem, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, DropdownMenu } from "../ui/context-menu";
import { initials } from "../../lib/initials";
import type { Translate } from "../../lib/messages";

export type ShellAccountInfo = {
  displayName: string;
  avatarUrl?: string;
};

type DesktopAccountDockProps = {
  account: ShellAccountInfo;
  theme: "light" | "dark" | "system";
  onThemeChange: (theme: "light" | "dark" | "system") => void;
  onSignOut: () => void;
  t: Translate;
};

/** The account row at the foot of the sidebar: who is signed in, and the menu behind it. */
export function DesktopAccountDock({
  account,
  theme,
  onThemeChange,
  onSignOut,
  t,
}: DesktopAccountDockProps) {
  return (
    <div data-testid="desktop-account-dock" className="min-w-0 flex-1">
      <DropdownMenu
        label={t("shell.accountMenu")}
        side="top"
        align="start"
        width={224}
        trigger={
          <button
            type="button"
            aria-label={t("shell.accountMenu")}
            title={t("shell.accountMenu")}
            className="flex h-8 w-full min-w-0 items-center gap-2 rounded-field px-1.5 text-left text-sm font-medium text-foreground outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-foreground/5"
          >
            <Avatar className="size-5 shrink-0">
              {account.avatarUrl ? <AvatarImage src={account.avatarUrl} alt="" /> : null}
              <AvatarFallback className="text-[10px]">{initials(account.displayName)}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1 truncate">{account.displayName}</span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        }
      >
        <ContextMenuLabel>{t("shell.appearance")}</ContextMenuLabel>
        {([
          ["light", t("shell.themeLight"), Sun],
          ["dark", t("shell.themeDark"), Moon],
          ["system", t("shell.themeSystem"), Monitor],
        ] as const).map(([value, label, Icon]) => (
          <ContextMenuCheckboxItem key={value} role="menuitemradio" checked={theme === value} closeOnSelect onSelect={() => onThemeChange(value)}>
            <Icon className="text-muted-foreground" />
            {label}
          </ContextMenuCheckboxItem>
        ))}
        <ExtensionSlot name="shell.account.settings" context={{ surface: "account", permissions: {} }} />
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onSignOut}>
          <LogOut />
          {t("shell.signOut")}
        </ContextMenuItem>
      </DropdownMenu>
    </div>
  );
}
