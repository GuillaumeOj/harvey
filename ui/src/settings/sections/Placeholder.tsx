import { t } from "@/i18n";
import type { SectionDef } from "../sections";

/** The 72 px circle with a 40 px line icon, shared by the placeholder and the error block. */
export function Illustration({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex size-[4.5rem] items-center justify-center rounded-full border-[1.5px] border-muted-foreground text-muted-foreground">
      {children}
    </div>
  );
}

/** Centred block a little above the middle of the body (ux §4). */
export function CenteredBlock({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[24rem] justify-center pt-[calc((100vh-3.25rem)*0.42-0.5rem)]">
      <div className="flex w-80 max-w-full flex-col items-center text-center">{children}</div>
    </div>
  );
}

/** Used by the nine sections that later issues fill in. */
export function Placeholder({ section }: { section: SectionDef }) {
  const Icon = section.icon;
  return (
    <CenteredBlock>
      <Illustration>
        <Icon className="size-10" strokeWidth={1.5} aria-hidden="true" />
      </Illustration>
      <h2 className="mt-4 text-[0.9375rem]/[1.25rem] font-[500] text-foreground">{t("settings.placeholder.title")}</h2>
      <p className="corps mt-1.5 text-muted-foreground">{t("settings.placeholder.body")}</p>
    </CenteredBlock>
  );
}
