import { registerDashboardExtra } from "@/features/dashboard/registry";
import { OnboardingReminder } from "./Reminder";

/** The reminder is the second banner, under the welcome one (ux §9.1, order 5). */
registerDashboardExtra({ id: "onboarding_reminder", order: 5, region: "banner", component: OnboardingReminder });
