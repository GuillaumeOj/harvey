/**
 * The block side menu, document variant only (ux-notes §7, ui-notes « Side menu »): `+` (insert a block below, opens
 * `/`) and the `⠿` drag handle, whose menu holds « Supprimer » only. BlockNote's own buttons and drag-and-drop,
 * without the colour and table-header items of its default menu.
 */
import { AddBlockButton, DragHandleButton, DragHandleMenu, RemoveBlockItem, SideMenu } from "@blocknote/react";
import { Trash2 } from "lucide-react";
import { harveyFr } from "./locale/fr";

function BlockMenu() {
  return (
    <DragHandleMenu>
      <RemoveBlockItem>
        <span className="harvey-block-menu-item">
          <Trash2 size={16} aria-hidden="true" />
          {harveyFr.sideMenu.remove}
        </span>
      </RemoveBlockItem>
    </DragHandleMenu>
  );
}

export function HarveySideMenu() {
  return (
    <SideMenu>
      <AddBlockButton />
      <DragHandleButton dragHandleMenu={BlockMenu} />
    </SideMenu>
  );
}
