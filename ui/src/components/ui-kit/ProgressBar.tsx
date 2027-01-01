/**
 * A progress bar. `value: null`: how far it is is not known, so a segment travels; under reduced motion the bar is
 * still and half filled.
 */
export function ProgressBar({
  label,
  value,
  max = 100,
  valueText,
}: {
  label: string;
  value: number | null;
  max?: number;
  valueText?: string | undefined;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value ?? undefined}
      aria-valuetext={valueText}
      className="h-[0.375rem] w-full overflow-hidden rounded-full bg-border"
    >
      {value === null ? (
        <div className="h-full w-[35%] animate-[kit-progress-travel_1.6s_linear_infinite] rounded-full bg-primary motion-reduce:w-1/2 motion-reduce:animate-none" />
      ) : (
        <div className="h-full rounded-full bg-primary" style={{ width: `${max > 0 ? (100 * value) / max : 0}%` }} />
      )}
    </div>
  );
}
