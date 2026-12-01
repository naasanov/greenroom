"use client";

import {
  Calendar,
  FolderOpen,
  ListMusic,
  LogOut,
  Settings,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { BandSwitcher, type BandSummary } from "@/components/app/band-switcher";
import { FeedbackWidget } from "@/components/feedback/feedback-widget";
import { StagingChangelogButton } from "@/components/staging/staging-changelog-button";
import { STAGING_ENABLED } from "@/components/staging/staging-flag";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Placement, ShellLayout } from "@/components/app/event-types";
import { cn } from "@/lib/utils";

export type TabKey = "events" | "library" | "files" | "roster";

/** When set, tabs render as links to this href instead of buttons. */
export type TabHref = (tab: TabKey) => string;

export const NAV_TABS: { key: TabKey; label: string; icon: LucideIcon }[] = [
  { key: "events", label: "Events", icon: Calendar },
  { key: "library", label: "Music Library", icon: ListMusic },
  { key: "files", label: "Files", icon: FolderOpen },
  { key: "roster", label: "Roster", icon: Users },
];

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** Thin bar shown while the browser reports no connection. */
function OfflineBar() {
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <div
      role="status"
      data-testid="offline-bar"
      className="border-b bg-muted px-3 py-1.5 text-center text-xs text-muted-foreground"
    >
      You are offline. Showing what was last loaded; changes will not save.
    </div>
  );
}

const SHOW_BOTTOM: Record<ShellLayout, string> = {
  responsive: "md:hidden",
  mobile: "",
  desktop: "hidden",
};
const SHOW_TOP_TABS: Record<ShellLayout, string> = {
  responsive: "hidden md:flex",
  mobile: "hidden",
  desktop: "flex",
};

/** A tab control: a link when it has an href, otherwise a button. */
function TabItem({
  href,
  children,
  ...props
}: {
  href?: string;
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  onPointerEnter?: () => void;
  onFocus?: () => void;
  onTouchStart?: () => void;
  "aria-current"?: "page";
}) {
  if (href) {
    return (
      <Link href={href} {...props}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" {...props}>
      {children}
    </button>
  );
}

/** Mobile bottom tab bar (tap only). Hidden on desktop in responsive layout. */
export function BottomTabBar({
  active,
  onChange,
  onTabIntent,
  tabHref,
  layout = "responsive",
  placement = "fixed",
  className,
}: {
  active: TabKey | null;
  onChange?: (tab: TabKey) => void;
  /** Pointer-enter, focus, or touch on a tab: warm what it will need. */
  onTabIntent?: (tab: TabKey) => void;
  tabHref?: TabHref;
  layout?: ShellLayout;
  placement?: Placement;
  className?: string;
}) {
  return (
    <nav
      aria-label="Primary"
      data-testid="bottom-tab-bar"
      className={cn(
        placement === "fixed" ? "fixed" : "absolute",
        "inset-x-0 bottom-0 z-30 border-t bg-background/90 pb-safe backdrop-blur-lg",
        SHOW_BOTTOM[layout],
        className,
      )}
    >
      <ul className="mx-auto grid h-[var(--tabbar-h)] max-w-lg grid-cols-4">
        {NAV_TABS.map((t) => {
          const isActive = t.key === active;
          return (
            <li key={t.key} className="flex">
              <TabItem
                href={tabHref?.(t.key)}
                aria-current={isActive ? "page" : undefined}
                onClick={() => onChange?.(t.key)}
                onPointerEnter={() => onTabIntent?.(t.key)}
                onFocus={() => onTabIntent?.(t.key)}
                onTouchStart={() => onTabIntent?.(t.key)}
                className={cn(
                  "flex flex-1 flex-col items-center justify-center gap-0.5 text-[0.7rem] font-medium outline-none transition-colors focus-visible:bg-muted",
                  isActive ? "text-primary" : "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex h-8 w-14 items-center justify-center rounded-full transition-colors",
                    isActive && "bg-gig-soft",
                  )}
                >
                  <t.icon
                    className="size-[1.375rem]"
                    strokeWidth={isActive ? 2.25 : 1.75}
                  />
                </span>
                {t.label}
              </TabItem>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Desktop top tabs. Hidden on mobile in responsive layout. */
export function TopTabs({
  active,
  onChange,
  onTabIntent,
  tabHref,
  layout = "responsive",
  className,
}: {
  active: TabKey | null;
  onChange?: (tab: TabKey) => void;
  /** Pointer-enter, focus, or touch on a tab: warm what it will need. */
  onTabIntent?: (tab: TabKey) => void;
  tabHref?: TabHref;
  layout?: ShellLayout;
  className?: string;
}) {
  return (
    <nav
      aria-label="Primary"
      data-testid="top-tabs"
      className={cn("items-center gap-1", SHOW_TOP_TABS[layout], className)}
    >
      {NAV_TABS.map((t) => {
        const isActive = t.key === active;
        return (
          <TabItem
            key={t.key}
            href={tabHref?.(t.key)}
            aria-current={isActive ? "page" : undefined}
            onClick={() => onChange?.(t.key)}
            onPointerEnter={() => onTabIntent?.(t.key)}
            onFocus={() => onTabIntent?.(t.key)}
            onTouchStart={() => onTabIntent?.(t.key)}
            className={cn(
              "flex h-11 items-center gap-2 rounded-xl px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
              isActive
                ? "bg-gig-soft text-gig-soft-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <t.icon className="size-[1.125rem]" />
            {t.label}
          </TabItem>
        );
      })}
    </nav>
  );
}

/** Profile photo that opens a menu with Settings and Sign out. */
export function ProfileButton({
  name,
  imageUrl,
  onSettings,
  onSignOut,
}: {
  name?: string;
  imageUrl?: string | null;
  onSettings?: () => void;
  onSignOut?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Profile and settings"
          className="flex size-11 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=open]:bg-muted"
        >
          <Avatar className="size-9">
            {imageUrl ? <AvatarImage src={imageUrl} alt="" /> : null}
            <AvatarFallback className="bg-secondary text-secondary-foreground">
              {name ? (
                name.slice(0, 1).toUpperCase()
              ) : (
                <UserRound className="size-5" />
              )}
            </AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={onSettings} className="gap-3">
          <Settings />
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onSignOut} className="gap-3">
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Top bar (band switcher, desktop tabs, profile) + content + mobile tab bar.
 * Presentational: the active tab comes from props; pass tabHref to make tabs links.
 */
export function AppShell({
  bands,
  activeBandId,
  onBandChange,
  onCreateBand,
  onBandSettings,
  activeTab,
  onTabChange,
  onTabIntent,
  tabHref,
  profile,
  onProfileSettings,
  onSignOut,
  layout = "responsive",
  placement = "fixed",
  children,
  className,
}: {
  bands: BandSummary[];
  activeBandId: string;
  onBandChange?: (id: string) => void;
  onCreateBand?: () => void;
  onBandSettings?: (bandId: string) => void;
  /** Null on pages outside the tabs (e.g. settings). */
  activeTab: TabKey | null;
  onTabChange?: (tab: TabKey) => void;
  onTabIntent?: (tab: TabKey) => void;
  tabHref?: TabHref;
  profile?: { name?: string; imageUrl?: string | null };
  onProfileSettings?: () => void;
  onSignOut?: () => void;
  layout?: ShellLayout;
  placement?: Placement;
  children?: ReactNode;
  className?: string;
}) {
  const contained = placement === "contained";
  return (
    <div
      className={cn(
        "relative flex flex-col bg-background",
        contained ? "h-full min-h-0" : "min-h-dvh",
        className,
      )}
    >
      <header
        data-testid="top-bar"
        className={cn(
          "pt-safe z-20 border-b bg-background/90 backdrop-blur-lg",
          contained ? "shrink-0" : "sticky top-0",
        )}
      >
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-2 px-3">
          <BandSwitcher
            bands={bands}
            activeId={activeBandId}
            onSelect={onBandChange}
            onCreate={onCreateBand}
            onSettings={onBandSettings}
            className="max-w-[60%] md:max-w-64"
          />
          <TopTabs
            active={activeTab}
            onChange={onTabChange}
            onTabIntent={onTabIntent}
            tabHref={tabHref}
            layout={layout}
            className="ml-3"
          />
          <div className="flex-1" />
          {STAGING_ENABLED ? <StagingChangelogButton /> : null}
          <FeedbackWidget bandId={activeBandId} />
          <ProfileButton
            {...profile}
            onSettings={onProfileSettings}
            onSignOut={onSignOut}
          />
        </div>
      </header>
      <OfflineBar />
      <main
        className={cn(
          "flex-1",
          contained && "min-h-0 overflow-y-auto",
          // Room for the tab bar so content never hides behind it.
          layout !== "desktop" &&
            "pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))]",
          layout === "responsive" && "md:pb-0",
        )}
      >
        {children}
      </main>
      <BottomTabBar
        active={activeTab}
        onChange={onTabChange}
        onTabIntent={onTabIntent}
        tabHref={tabHref}
        layout={layout}
        placement={placement}
      />
    </div>
  );
}
