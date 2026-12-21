import { Link } from "@tanstack/react-router";
import { openSettings } from "@/app/settingsWindow";
import { Button, buttonVariants } from "@/components/ui/button";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { DashboardBanner } from "../chrome/DashboardBanner";
import { DASHBOARD_ORDER, registerDashboardCard } from "../registry";

/** The kit's small buttons with the shell's keyboard-only focus ring. */
const action = (variant: "default" | "outline") =>
  cn(buttonVariants({ variant, size: "sm" }), "focus-visible:ring-0", FOCUS_RING);

/** « Bienvenue dans Harvey. » (dashboard-ux.md §8): shown while the database has no client or prospect. */
export function WelcomeBanner() {
  return (
    <DashboardBanner
      title={t("dashboard.welcome.title")}
      actions={
        <>
          <Link to="/clients" className={action("default")}>
            {t("dashboard.welcome.clients")}
          </Link>
          <Link to="/prospects" className={action("outline")}>
            {t("dashboard.welcome.prospects")}
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn("focus-visible:ring-0", FOCUS_RING)}
            onClick={openSettings}
          >
            {t("dashboard.welcome.settings")}
          </Button>
        </>
      }
    >
      {t("dashboard.welcome.body")}
    </DashboardBanner>
  );
}

registerDashboardCard({
  id: "welcome",
  order: DASHBOARD_ORDER.welcome,
  region: "banner",
  titleKey: "dashboard.welcome.title",
  select: (d) => d.cards.welcome,
  component: WelcomeBanner,
});
