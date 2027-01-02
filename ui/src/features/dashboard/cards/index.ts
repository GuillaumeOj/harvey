/**
 * Every dashboard element, registered at import time (spec decision 6). A later card adds one import of its
 * feature's `dashboard.ts` here.
 */
import "./welcome";
import "@/features/clients/dashboard";
import "@/features/onboarding/dashboard";
import "@/features/backup/dashboard";
import "@/features/matters/dashboard";
