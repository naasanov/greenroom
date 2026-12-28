"use client";

import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  type Modifier,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";
import { useState, type ReactNode } from "react";
import type { FileEntry } from "@greenroom/shared";
import { isProtected } from "./file-utils";

const DROP_PREFIX = "drop:";

/** Only plain folders take drops; gig folders, the gigs root and Profile photos are not destinations. */
const isDropFolder = (e: FileEntry) => e.kind === "folder" && !isProtected(e);

/** Centers the overlay on the cursor instead of keeping the grab offset. */
const snapToCursor: Modifier = ({
  activatorEvent,
  draggingNodeRect,
  transform,
}) => {
  const point = activatorEvent ? getEventCoordinates(activatorEvent) : null;
  if (!point || !draggingNodeRect) return transform;
  return {
    ...transform,
    x:
      transform.x +
      point.x -
      draggingNodeRect.left -
      draggingNodeRect.width / 2,
    y:
      transform.y +
      point.y -
      draggingNodeRect.top -
      draggingNodeRect.height / 2,
  };
};

/**
 * Mouse drag of Files entries onto folder rows. `countFor` is how many entries a drag
 * of that id carries (the whole selection when it is selected); `onDrop` gets the dragged
 * id and the folder id. Touch keeps scrolling and uses the Move drawer instead.
 */
export function FilesDnd({
  countFor,
  onDrop,
  children,
}: {
  countFor: (draggedId: string) => number;
  onDrop: (draggedId: string, folderId: string) => void;
  children: ReactNode;
}) {
  const [count, setCount] = useState<number | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
  );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(e) => setCount(countFor(String(e.active.id)))}
      onDragEnd={(e) => {
        setCount(null);
        const over = e.over ? String(e.over.id) : null;
        if (over?.startsWith(DROP_PREFIX))
          onDrop(String(e.active.id), over.slice(DROP_PREFIX.length));
      }}
      onDragCancel={() => setCount(null)}
    >
      {children}
      <DragOverlay dropAnimation={null} zIndex={60} modifiers={[snapToCursor]}>
        {count !== null ? (
          <div
            data-testid="files-drag-overlay"
            className="w-fit rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-lift"
          >
            {count === 1 ? "Move 1 item" : `Move ${count} items`}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

/** Makes a breadcrumb segment a drop target; `over` is true while a drag hovers it. */
export function useCrumbDrop(id: string, disabled: boolean) {
  const drop = useDroppable({ id: `${DROP_PREFIX}${id}`, disabled });
  return { ref: drop.setNodeRef, over: drop.isOver };
}

/** Props (node callback and mouse handlers) that make an entry draggable, and a folder entry a drop target. */
export function useEntryDnd(entry: FileEntry) {
  const drag = useDraggable({ id: entry.id, disabled: isProtected(entry) });
  const drop = useDroppable({
    id: `${DROP_PREFIX}${entry.id}`,
    disabled: !isDropFolder(entry),
  });
  return {
    /** A drag is hovering this folder (not the one being dragged). */
    over: drop.isOver && !drag.isDragging,
    dragging: drag.isDragging,
    props: {
      ref: (el: HTMLElement | null) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      },
      onMouseDown: drag.listeners?.onMouseDown as
        ((e: React.MouseEvent) => void) | undefined,
      // Links and thumbnails start native drags that would swallow the mouse events.
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
    },
  };
}
