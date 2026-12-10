"use client";

import { Plus } from "lucide-react";
import type { CalendarEvent } from "@greenroom/shared";
import { BottomDrawer } from "@/components/app/bottom-drawer";
import { AgendaCard } from "@/components/events/agenda-sheet";
import { dayLabel, occursOn, toCalendarInput } from "@/components/events/time";
import { Button } from "@/components/ui/button";

/** One day's events with an add button, opened by tapping a day on phones. */
export function DayDrawer({
  open,
  date,
  events,
  onClose,
  onSelect,
  onAdd,
}: {
  open: boolean;
  /** `YYYY-MM-DD`. */
  date: string;
  /** The visible range's events; only the ones on `date` are listed. */
  events: CalendarEvent[];
  onClose: () => void;
  onSelect: (event: CalendarEvent) => void;
  onAdd: () => void;
}) {
  const onDay = events
    .filter((e) => occursOn(e, date))
    .sort((a, b) =>
      toCalendarInput(a).start.localeCompare(toCalendarInput(b).start),
    );
  return (
    <BottomDrawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={dayLabel(date)}
      bodyClassName="pb-3"
      footer={
        <Button size="lg" className="w-full" onClick={onAdd}>
          <Plus />
          Add event
        </Button>
      }
    >
      <div data-testid="day-list" className="flex flex-col gap-2.5 pt-1">
        {onDay.map((e) => (
          <AgendaCard
            key={e.id}
            event={e}
            day={date}
            past={false}
            onSelect={onSelect}
          />
        ))}
      </div>
    </BottomDrawer>
  );
}
