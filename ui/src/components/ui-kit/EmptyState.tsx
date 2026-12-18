import type { LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import agenda from "../../../../brand/empty-states/agenda.svg?url";
import clients from "../../../../brand/empty-states/clients.svg?url";
import dossiers from "../../../../brand/empty-states/dossiers.svg?url";
import facturation from "../../../../brand/empty-states/facturation.svg?url";
import personnes from "../../../../brand/empty-states/personnes.svg?url";
import prospects from "../../../../brand/empty-states/prospects.svg?url";
import recherche from "../../../../brand/empty-states/recherche.svg?url";
import societes from "../../../../brand/empty-states/societes.svg?url";
import temps from "../../../../brand/empty-states/temps.svg?url";
import { PRIMARY_BUTTON } from "./buttons";

/** The file names of `brand/empty-states/` (without `.svg`). A test keeps this and the folder in step. */
export type EmptyIllustration =
  | "clients"
  | "prospects"
  | "personnes"
  | "societes"
  | "dossiers"
  | "temps"
  | "facturation"
  | "agenda"
  | "recherche";

export const ILLUSTRATIONS: Record<EmptyIllustration, string> = {
  clients,
  prospects,
  personnes,
  societes,
  dossiers,
  temps,
  facturation,
  agenda,
  recherche,
};

/** Quoted: a production build inlines the SVG as a data URI that holds single quotes, which unquoted ends the `url()`. */
export function maskUrl(illustration: EmptyIllustration): string {
  return `url("${ILLUSTRATIONS[illustration]}")`;
}

export interface EmptyStateProps {
  /** Absent: no drawing and no spacer (« Bientôt disponible »). */
  illustration?: EmptyIllustration;
  title: string;
  text?: string;
  /** A creation action carries its `plus` icon; a clearing one has none. */
  action?: { label: string; onClick: () => void; icon?: LucideIcon };
}

/** The body of a page or list with nothing to show: drawing, title (`h2`), one line, one action (kit-ux.md §5). */
export function EmptyState({ illustration, title, text, action }: EmptyStateProps) {
  const Icon = action?.icon;
  return (
    <div data-slot="empty-state" className="mx-auto flex max-w-112 flex-col items-center gap-2 pb-15 text-center">
      {illustration && (
        <>
          {/* Black strokes only shape the mask; the colour is the token's, so it follows light and dark. */}
          <span
            aria-hidden="true"
            data-illustration={illustration}
            className="size-(--kit-illustration) bg-muted-foreground mask-(--illustration) mask-contain mask-center mask-no-repeat"
            style={{ "--illustration": maskUrl(illustration) } as CSSProperties}
          />
          <div aria-hidden="true" className="h-2" />
        </>
      )}
      <h2 className="titre-section text-foreground">{title}</h2>
      {text && <p className="corps max-w-112 text-muted-foreground">{text}</p>}
      {action && (
        <>
          <div aria-hidden="true" className="h-2" />
          <Button className={PRIMARY_BUTTON} onClick={action.onClick}>
            {Icon && <Icon aria-hidden="true" />}
            {action.label}
          </Button>
        </>
      )}
    </div>
  );
}
