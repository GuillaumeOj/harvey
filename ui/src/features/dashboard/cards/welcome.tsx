import { Link } from "@tanstack/react-router";
import { openSettings } from "@/app/settingsWindow";
import { t } from "@/i18n";
import { DashboardBanner } from "../chrome/DashboardBanner";
import { kitButton } from "../chrome/shared";
import { DASHBOARD_ORDER, registerDashboardCard } from "../registry";

/** « Bienvenue dans Harvey. » (dashboard-ux.md §8): shown while the database has no client or prospect. */
export function WelcomeBanner() {
  return (
    <DashboardBanner
      title={t("dashboard.welcome.title")}
      actions={
        <>
          <Link to="/clients" className={kitButton("default")}>
            {t("dashboard.welcome.clients")}
          </Link>
          <Link to="/prospects" className={kitButton("outline")}>
            {t("dashboard.welcome.prospects")}
          </Link>
          <button type="button" className={kitButton("ghost")} onClick={() => openSettings()}>
            {t("dashboard.welcome.settings")}
          </button>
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
