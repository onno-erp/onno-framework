import { useMessages } from "../../providers/messages-provider";
import { useEffect, useState } from "react";
import { toast } from "../ui/toast";
import { useAppReadOnly } from "../../lib/read-only";
import { api } from "../../lib/api";
import { queryClient, settingsKey } from "../../lib/query";
import { notifyError } from "../../lib/notify-error";
import type { SettingMeta } from "../../lib/types";
import { Boundary } from "../pages/boundary";
import { Card, CardContent } from "../ui/card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { HintIcon } from "../ui/hint-icon";
import { WidgetSkeleton } from "./widget-state";

/**
 * An input bound to a single framework {@code @Constant}, placed on any page via
 * {@code <Setting constant="<name>" />}. It loads the current
 * value from SettingsController ({@code settings.edit} only, {@code GET /api/settings}), renders a text/number
 * field or a switch by the constant's type, and persists edits with {@code PUT /api/settings}.
 *
 * This is the whole "settings" surface now: no bespoke editor or dedicated page — settings is just
 * an ordinary page that drops one of these per constant it wants to expose.
 */

const isBool = (t: string) => /^(boolean|Boolean)$/.test(t);
const isNum = (t: string) =>
  /^(Integer|Long|Double|Float|Short|BigDecimal|int|long|double)$/.test(t);

/** Props of {@link Setting}. */
export interface SettingProps {
  /** The `@Constant`'s name, e.g. `"Store Name"` (typed from the generated model). */
  constant: string;
  /** The field label (default: the constant's display name). */
  title?: string;
  /** Help text behind a `?` next to the label. */
  hint?: string;
  /** An explicit label that wins over `title`. */
  label?: string;
}

export function Setting(props: SettingProps) {
  const t = useMessages();
  return (
    <Boundary label={props.title || props.label || t("setting.title")}>
      <SettingBody {...props} />
    </Boundary>
  );
}

function SettingBody({ constant, title, hint, label: labelProp }: SettingProps) {
  const readOnly = useAppReadOnly();
  const t = useMessages();
  const name = constant ?? "";
  const [meta, setMeta] = useState<SettingMeta | null>(null);
  const [value, setValue] = useState<unknown>("");
  const [baseline, setBaseline] = useState<unknown>("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!name) {
      setError(t("setting.missing"));
      return;
    }
    let cancelled = false;
    queryClient
      .fetchQuery({ queryKey: settingsKey, queryFn: () => api.getSettings() })
      .then((all) => {
        if (cancelled) return;
        const found = all.find((s) => s.name === name) ?? null;
        if (!found) {
          setError(t("setting.unknown", { name }));
          return;
        }
        const v = isBool(found.type) ? found.value === true : found.value ?? "";
        setMeta(found);
        setValue(v);
        setBaseline(v);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [name, t]);

  const dirty = String(value) !== String(baseline);

  const save = async () => {
    if (!meta || readOnly) return;
    setSaving(true);
    try {
      // Silent: this widget owns the failure toast (with its "Couldn't save" context).
      await api.saveSettings({ [meta.name]: value }, { silent: true });
      toast.success(t("setting.saved"));
      setBaseline(value);
      void queryClient.invalidateQueries({ queryKey: settingsKey });
    } catch (e) {
      notifyError(e, { format: (error) => t("form.saveError", { error }) });
    } finally {
      setSaving(false);
    }
  };

  // An explicit `label` wins, then the author's `title`; the constant's name is the fallback.
  const label = labelProp || title || meta?.name;

  return (
    <Card className="pointer-events-auto w-full">
      <CardContent className="p-5">
        <div className="flex items-center gap-1.5">
          <Label htmlFor={`setting-${name}`} className="text-sm font-medium text-foreground">
            {label}
          </Label>
          {hint ? <HintIcon text={hint} /> : null}
        </div>

        {error ? (
          <p className="mt-3 text-sm text-destructive-text">{error}</p>
        ) : !meta ? (
          <WidgetSkeleton className="mt-3 h-9" />
        ) : (
          <div className="mt-3 flex items-center gap-2">
            {isBool(meta.type) ? (
              <Switch
                disabled={readOnly}
                id={`setting-${name}`}
                checked={value === true}
                onCheckedChange={(v) => setValue(v)}
              />
            ) : (
              <Input
                disabled={readOnly}
                id={`setting-${name}`}
                type={isNum(meta.type) ? "number" : "text"}
                className="w-full"
                value={(value as string) ?? ""}
                onChange={(e) =>
                  setValue(
                    isNum(meta.type)
                      ? e.target.value === ""
                        ? ""
                        : Number(e.target.value)
                      : e.target.value
                  )
                }
              />
            )}
            {!readOnly && <Button type="button" className="shrink-0" tooltip={false} disabled={saving || !dirty} onClick={() => void save()}>
              {saving ? <Spinner /> : null}{t("setting.save")}
            </Button>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
