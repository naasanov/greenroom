"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import type { FilesFolderListing } from "@greenroom/shared";
import { folderPath } from "@/lib/files-path";

/** Replaces a bare-id, stale-name or `/files/root` address with the folder's canonical one, keeping `?file=`. */
export function useCanonicalFolderUrl(listing: FilesFolderListing | undefined) {
  const router = useRouter();
  const pathname = usePathname();
  const folder = listing?.folder;
  const canonical = folder
    ? folder.isRoot
      ? "/files"
      : folderPath(folder.id, folder.name)
    : null;
  useEffect(() => {
    if (!canonical || canonical === pathname) return;
    const { search, hash } = window.location;
    router.replace(`${canonical}${search}${hash}`);
  }, [canonical, pathname, router]);
}
