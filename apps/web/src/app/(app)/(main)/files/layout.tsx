import { Suspense, type ReactNode } from "react";
import { FilesSkeleton } from "@/components/files/files-skeleton";
import { FilesTab } from "@/components/files/files-tab";

/** Holds the Files view above the folder segment, so changing folder never remounts it. */
export default function FilesLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense
        fallback={
          <div className="mx-auto w-full max-w-5xl p-3 pb-28 md:p-4">
            <FilesSkeleton />
          </div>
        }
      >
        <FilesTab />
      </Suspense>
      {children}
    </>
  );
}
