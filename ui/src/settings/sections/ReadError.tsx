import { CircleAlert } from "lucide-react";
import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { IpcError } from "@/lib/ipc";
import { CenteredBlock, Illustration } from "./Placeholder";

/** The block shown when a read fails (ux §6.5): the read-specific sentence and « Réessayer ». */
export function ReadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const storage = error instanceof IpcError && error.error.kind === "storage";
  return (
    <CenteredBlock>
      <div role="alert" className="flex flex-col items-center">
        <Illustration>
          <CircleAlert className="size-10 text-destructive" strokeWidth={1.5} aria-hidden="true" />
        </Illustration>
        <h2 className="mt-4 text-[0.9375rem]/[1.25rem] font-[500] text-foreground">{t("settings.error.title")}</h2>
        <p className="corps mt-1.5 text-muted-foreground">
          {t(storage ? "settings.error.read_storage" : "settings.error.read_internal")}
        </p>
      </div>
      <Button variant="outline" className="mt-4" onClick={onRetry}>
        {t("settings.error.retry")}
      </Button>
    </CenteredBlock>
  );
}

interface BoundaryProps {
  /** The section id: another section starts clean. */
  resetKey: string;
  /** « Réessayer »: refetch what failed, then render the section again. */
  onRetry: () => void;
  /** The boundary starts clean (retry or another section): lets the queries read again instead of rethrowing. */
  onReset: () => void;
  children: ReactNode;
}

/** Catches the read errors a section's queries throw (`throwOnError`) and shows the error block instead. */
export class SectionBoundary extends Component<BoundaryProps, { error: unknown; failed: boolean }> {
  override state = { error: null as unknown, failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  override componentDidUpdate(prev: BoundaryProps) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) {
      this.props.onReset();
      this.setState({ error: null, failed: false });
    }
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ReadError
        error={this.state.error}
        onRetry={() => {
          this.props.onReset();
          this.props.onRetry();
          this.setState({ error: null, failed: false });
        }}
      />
    );
  }
}
