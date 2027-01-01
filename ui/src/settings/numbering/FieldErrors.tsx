import { InlineError } from "@/components/ui-kit/InlineError";

/** The errors of a field, described by this one `id`. The announcer says them: no alert. */
export function FieldErrors({ id, errors, className }: { id: string; errors: readonly string[]; className?: string }) {
  if (errors.length === 0) return null;
  return (
    <div id={id}>
      {errors.map((message) => (
        <InlineError key={message} message={message} alert={false} {...(className && { className })} />
      ))}
    </div>
  );
}
