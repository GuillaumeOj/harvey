import type { ReactNode, Ref } from "react";

/**
 * The full-window message of the screens that stand in for the app (startup error, restore): an icon, the `h1`, a
 * sentence, then one button. The caller moves the focus: to the title (`titleRef`) or to its button.
 */
export function MessageScreen({
  ref,
  icon,
  title,
  titleRef,
  body,
  alert = false,
  className,
  children,
}: {
  ref?: Ref<HTMLElement>;
  icon?: ReactNode;
  title: string;
  titleRef?: Ref<HTMLHeadingElement>;
  body: string;
  /** Read at once by a screen reader. */
  alert?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <main
      ref={ref}
      data-tauri-drag-region
      className={`flex min-h-screen w-full flex-col items-center justify-center bg-background p-8 ${className ?? ""}`}
    >
      <div
        {...(alert && { role: "alert" })}
        className="flex w-full max-w-[30rem] flex-col items-center gap-8 text-center"
      >
        <div className="flex flex-col items-center gap-3">
          {icon}
          <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="titre-page text-foreground outline-none">
            {title}
          </h1>
          <p className="corps text-muted-foreground">{body}</p>
        </div>
        {children}
      </div>
    </main>
  );
}
