import { useState } from "react";
import type { RefList } from "@/bindings";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { ListChooser } from "../reference/ListChooser";
import { ListEditor, ListNotice } from "../reference/ListEditor";
import { LIST_ORDER } from "../reference/model";
import type { Notice } from "../reference/ValueGrid";

/** The chosen list is kept for the window's session, not stored (spec decision 4). */
let sessionList: RefList = LIST_ORDER[0] as RefList;

/** The list the section shows when it opens next. */
export function setSessionList(list: RefList) {
  sessionList = list;
}

/** Test seam: a new session starts on the first list. */
export function resetSessionList() {
  setSessionList(LIST_ORDER[0] as RefList);
}

/** Réglages › Listes de choix (#44): the intro, the list chooser and the chosen list's values. */
export function ReferenceLists() {
  const [list, setList] = useState<RefList>(sessionList);
  const [notice, setNotice] = useState<Notice | null>(null);

  const choose = (next: RefList) => {
    setSessionList(next);
    setList(next);
    setNotice(null);
  };

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-4">
        <p className="corps text-muted-foreground">{t("ref.intro")}</p>
        {notice && <ListNotice notice={notice} list={list} onClose={() => setNotice(null)} />}
        <ListChooser value={list} onChange={choose} />
        <ListEditor key={list} list={list} onNotice={setNotice} />
      </div>
    </TooltipProvider>
  );
}
