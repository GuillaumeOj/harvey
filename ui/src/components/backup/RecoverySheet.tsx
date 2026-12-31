import { createPortal } from "react-dom";
import { t } from "@/i18n";
import { formatDate, todayLocalDate } from "@/lib/format";

/** The fonts of the sheet: they load on first use, and nothing on screen may have used them before the print. */
const FONTS = ['400 11pt "Inter"', '600 22pt "Inter"', '400 14pt "JetBrains Mono"'];

/** Resolves once the sheet can print in its own fonts. A font that fails is not a reason not to print. */
export async function loadSheetFonts(): Promise<void> {
  await Promise.allSettled(FONTS.map((font) => document.fonts?.load(font)));
}

/**
 * The printed recovery key, a direct child of `body` that only the print CSS shows (recovery-sheet.css). It holds the
 * key: mount it only while the key is on screen.
 */
export function RecoverySheet({ text }: { text: string }) {
  return createPortal(
    <div className="recovery-sheet" aria-hidden="true">
      <h1>{t("backup.sheet.title")}</h1>
      <p>{t("backup.sheet.intro")}</p>
      <pre>{text}</pre>
      <p>{t("backup.sheet.date", { date: formatDate(todayLocalDate()) })}</p>
      <h2>{t("backup.sheet.use.title")}</h2>
      <ol>
        <li>{t("backup.sheet.use.1")}</li>
        <li>{t("backup.sheet.use.2")}</li>
        <li>{t("backup.sheet.use.3")}</li>
        <li>{t("backup.sheet.use.4")}</li>
      </ol>
      <h2>{t("backup.sheet.keep.title")}</h2>
      <p>{t("backup.sheet.keep.body")}</p>
    </div>,
    document.body,
  );
}
