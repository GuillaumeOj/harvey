import { useEffect, useState } from "react";
import { t } from "@/i18n";

/** « Ouverture de Harvey… », fading in over the window background. */
export function LoadingScreen() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <main
      data-tauri-drag-region
      className="flex min-h-screen w-full flex-col items-center justify-center bg-background"
    >
      <div
        role="status"
        aria-live="polite"
        className={`flex flex-col items-center gap-3 transition-opacity ${visible ? "opacity-100" : "opacity-0"}`}
      >
        <svg className="size-5 animate-spin" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill="none" strokeWidth="2" className="stroke-border" />
          <path
            d="M10 1 A9 9 0 0 1 19 10"
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            className="stroke-primary"
          />
        </svg>
        <p className="corps text-muted-foreground">{t("startup.loading")}</p>
      </div>
    </main>
  );
}
