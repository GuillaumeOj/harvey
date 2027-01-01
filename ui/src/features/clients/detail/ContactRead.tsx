/** What a card needs of the person or the company of a client, while it is read and when it cannot be. */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { formatReadError } from "@/lib/errors";
import { SkeletonRows } from "../../contacts/detail/SkeletonRows";
import type { Client, Company, Person } from "../../contacts/keys";
import { useRecord } from "../../contacts/queries";

export const useContactOf = ({ contact }: Client) => useRecord(contact.kind, contact.id);

export function ContactRead({
  query,
  rows,
  children,
}: {
  query: ReturnType<typeof useContactOf>;
  /** The lines of its skeleton. */
  rows: number;
  children: (contact: Person | Company) => ReactNode;
}) {
  if (query.data) return children(query.data);
  if (!query.isError) return <SkeletonRows count={rows} />;
  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <p role="alert" className="corps text-muted-foreground">
        {formatReadError(query.error)}
      </p>
      <Button variant="outline" className={SECONDARY_BUTTON} onClick={() => void query.refetch()}>
        {t("table.error.retry")}
      </Button>
    </div>
  );
}
