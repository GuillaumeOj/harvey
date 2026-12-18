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

/** Block whose vertical centre sits at 42 % of the body (frames 01 and 09c): it fills the body, header and padding out. */
export function CenteredBlock({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative h-[max(24rem,calc(100vh-3.25rem-2.5rem))]">
      <div className="absolute top-[calc(42%+0.55rem)] left-1/2 flex w-80 max-w-full -translate-x-1/2 -translate-y-1/2 flex-col items-center text-center">
        {children}
      </div>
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
