import { Info } from "lucide-react";
import { useCallback, useId, useLayoutEffect, useRef } from "react";
import type { LoginItemStatus } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ON_TINT_SECONDARY_BUTTON, SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { InlineError } from "../InlineError";
import { Notice } from "../Notice";
import { SavedFeedback } from "../SavedFeedback";
import { ROW_BASE } from "../SettingGroup";
import type { useLoginItem } from "./useLoginItem";

type Props = Omit<ReturnType<typeof useLoginItem>, "status"> & { status: LoginItemStatus };

/** « Ouvrir Harvey à la connexion » with its switch and, in some states, a status block under it (ux §1–2). */
export function LoginItemRow({ status, busy, slow, saved, error, setEnabled, openSettings }: Props) {
  const id = useId();
  const helpId = `${id}-help`;
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const errorId = `${id}-error`;
  const unavailableId = `${id}-unavailable`;

  const approval = status === "requires_approval";
  const unavailable = status === "unavailable";
  // « Introuvable » only speaks for itself: beside a notice or an unavailable build it would contradict them.
  const shownError = unavailable || (error?.kind === "not_found" && status !== "not_found") ? null : error;
  const describedBy = [helpId, approval && `${titleId} ${bodyId}`, shownError && errorId, unavailable && unavailableId]
    .filter(Boolean)
    .join(" ");

  // The button goes away with its block (approval granted): focus goes to the switch, not to the page.
  const switchRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const buttonRef = useCallback((button: HTMLButtonElement | null) => {
    return () => {
      if (button && document.activeElement === button) refocus.current = true;
    };
  }, []);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    switchRef.current?.focus();
  });

  return (
    <div className={ROW_BASE}>
      <div className="mt-[0.0625rem] min-w-0 flex-1">
        <label htmlFor={id} className="corps-fort block text-foreground">
          {t("settings.startup.login.label")}
        </label>
        <p id={helpId} className="mt-0.5 text-[0.75rem]/[1rem] text-muted-foreground">
          {t("settings.startup.login.help")}
        </p>
      </div>
      {/* Where large text leaves no room, the feedback goes under the switch. */}
      <div className="relative ml-auto flex shrink-0 justify-end self-start @max-[20rem]:flex-col-reverse @max-[20rem]:items-end @max-[20rem]:gap-1">
        {(slow || saved) && (
          <SavedFeedback
            label={t(slow ? "settings.startup.busy" : "settings.saved")}
            check={!slow}
            fading={!slow && saved === "fading"}
            className="absolute top-0 right-full bottom-0 mr-3 @max-[20rem]:static @max-[20rem]:mr-0"
          />
        )}
        <Switch
          ref={switchRef}
          id={id}
          checked={status === "enabled" || approval}
          onCheckedChange={(checked) => void setEnabled(checked)}
          // Never `disabled`: it would drop the keyboard focus and take the switch out of the tab order.
          aria-disabled={busy || unavailable || undefined}
          aria-describedby={describedBy}
          className={cn((slow || unavailable) && "cursor-not-allowed opacity-50")}
        />
      </div>

      {approval && (
        <div className="flex basis-full flex-col">
          <Notice
            tone="attention"
            icon={Info}
            title={t("settings.startup.approval.title")}
            body={t("settings.startup.approval.body")}
            titleId={titleId}
            bodyId={bodyId}
          >
            <button
              ref={buttonRef}
              type="button"
              className={cn(ON_TINT_SECONDARY_BUTTON, WRAPPING_BUTTON, "mt-3")}
              onClick={() => void openSettings()}
            >
              {t("settings.startup.open_settings")}
            </button>
          </Notice>
          {shownError?.kind === "failed" && <InlineError id={errorId} message={shownError.message} />}
        </div>
      )}
      {!approval && shownError && (
        <div className="flex basis-full flex-col items-start gap-3">
          <InlineError
            id={errorId}
            className="mt-0"
            // Turning on ending in `not_found` is announced through the live region.
            alert={shownError.kind === "failed"}
            message={shownError.kind === "failed" ? shownError.message : t("settings.startup.not_found")}
          />
          <Button
            ref={buttonRef}
            variant="outline"
            className={cn(SECONDARY_BUTTON, WRAPPING_BUTTON)}
            onClick={() => void openSettings()}
          >
            {t("settings.startup.open_settings")}
          </Button>
        </div>
      )}
      {unavailable && (
        <p id={unavailableId} className="basis-full text-[0.75rem]/[1rem] text-muted-foreground">
          {t("settings.startup.unavailable")}
        </p>
      )}
    </div>
  );
}
