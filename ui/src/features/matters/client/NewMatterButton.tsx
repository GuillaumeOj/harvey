import { useId } from "react";
import { Button } from "@/components/ui/button";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { Hidden, Tip } from "@/components/ui-kit/Tip";
import { t } from "@/i18n";
import type { Client } from "../../contacts/keys";
import { useClientMatter } from "./useClientMatter";

/** On an archived client it stays focusable, and says why it does nothing. */
export function NewMatterButton({ record }: { record: Client }) {
  const { reason, open } = useClientMatter(record);
  const id = useId();
  return (
    <>
      {/* Under the button: above it, the tooltip would hide « Restaurer » of the banner. */}
      <Tip text={reason} side="bottom">
        <Button
          variant="outline"
          className={SECONDARY_BUTTON}
          aria-disabled={reason ? true : undefined}
          aria-describedby={reason ? id : undefined}
          onClick={(event) => open(event.currentTarget)}
        >
          {t("empty.dossiers.action")}
        </Button>
      </Tip>
      <Hidden id={id} text={reason} />
    </>
  );
}
