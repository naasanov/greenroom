import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ZipArchive } from "archiver";
import type { Response } from "express";
import {
  FILES_ERROR_CODES,
  FILES_ZIP_MAX_BYTES,
  FILES_ZIP_MAX_DEPTH,
  FILES_ZIP_MAX_FILES,
  FILES_ZIP_MAX_FOLDERS,
  FILES_ZIP_MAX_ITEMS,
  type FilesZipPlan,
} from "@greenroom/shared";
import {
  DRIVE_FOLDER_MIME,
  isNativeGoogleMime,
  isTransientDriveError,
  type DriveDownloadResult,
  type DriveFile,
} from "../integrations/index.js";
import {
  DriveStructureService,
  driveUnavailable,
  type DriveContext,
} from "../media/drive-structure.service.js";
import { dedupeName } from "../media/media-zip.service.js";
import { contentDisposition } from "../media/media-util.js";

const DRIVE_ID_RE = /^[A-Za-z0-9_-]{1,200}$/;
const isFolder = (f: DriveFile) => f.mimeType === DRIVE_FOLDER_MIME;

/** A name safe as one zip path segment: no separators, and never "." or "..". */
const segment = (name: string): string => {
  const safe = name.replace(/[\\/\0]/g, "_").trim();
  return !safe || safe === "." || safe === ".." ? "_" : safe;
};

/** Lowercase, hyphen-separated form of a name for use in a zip file name. */
const zipSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "") || "files";

/**
 * A lone folder zips as `<folder>.zip`. Anything else is `<parent>-<date>.zip`
 * when every item shares a parent below the root, else `greenroom-files-<date>.zip`.
 */
function zipNameFor(selected: DriveFile[], chains: DriveFile[][]): string {
  if (selected.length === 1 && isFolder(selected[0]!))
    return `${zipSlug(selected[0]!.name)}.zip`;
  const parents = new Set(chains.map((c) => c[1]?.id));
  const parent =
    chains[0]!.length > 2 && parents.size === 1 ? chains[0]![1] : null;
  const base = parent ? zipSlug(parent.name) : "greenroom-files";
  return `${base}-${new Date().toISOString().slice(0, 10)}.zip`;
}

interface ZipEntry {
  path: string;
  file: DriveFile;
}

interface ZipTree {
  entries: ZipEntry[];
  emptyDirs: string[];
  /** Paths of Google documents left out. */
  skippedDocs: string[];
  bytes: number;
  zipName: string;
}

const tooLarge = (message: string) =>
  new UnprocessableEntityException({
    code: FILES_ERROR_CODES.zipTooLarge,
    message,
  });

/** A headed list of names for the zip's text note, or "" when there are none. */
const noteSection = (heading: string, names: string[]): string =>
  names.length ? `${heading}\n${names.map((n) => `- ${n}`).join("\n")}\n` : "";

/** Plans and streams a zip of Files entries; folders are included recursively within the caps. */
@Injectable()
export class FilesZipService {
  private readonly log = new Logger(FilesZipService.name);

  constructor(private readonly structure: DriveStructureService) {}

  /** Walks the selection without downloading anything; throws the same errors the stream would. */
  async plan(
    bandId: string,
    idsParam: string | string[] | undefined,
  ): Promise<FilesZipPlan> {
    const { tree } = await this.walk(bandId, idsParam);
    return {
      files: tree.entries.length,
      bytes: tree.bytes,
      skippedDocs: tree.skippedDocs.length,
      zipName: tree.zipName,
    };
  }

  async stream(
    bandId: string,
    idsParam: string | string[] | undefined,
    res: Response,
  ): Promise<void> {
    const { ctx, tree } = await this.walk(bandId, idsParam);
    const archive = new ZipArchive({ store: true });
    archive.on("error", () => res.destroy());
    res.on("close", () => archive.abort());
    // Headers wait for the first entry, so a failure before it can still answer 503.
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        contentDisposition("attachment", tree.zipName),
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, no-store");
      archive.pipe(res);
    };

    const missing: string[] = [];
    const unfetched: string[] = [];
    for (const { path, file } of tree.entries) {
      if (res.destroyed || res.writableEnded) return;
      let dl: DriveDownloadResult;
      try {
        dl = await this.structure.drive.download(ctx.token, file.id);
      } catch (err) {
        this.log.warn(
          `files zip download failed fileId=${file.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        if (!isTransientDriveError(err)) throw err;
        if (!started) throw driveUnavailable();
        unfetched.push(path);
        continue;
      }
      if (dl.status !== "ok") {
        missing.push(path);
        continue;
      }
      if (res.destroyed || res.writableEnded) {
        dl.stream.destroy();
        return;
      }
      start();
      const entry = new Promise<void>((resolve) => {
        archive.once("entry", () => resolve());
        archive.once("error", () => resolve());
        res.once("close", () => resolve());
        if (res.destroyed) resolve();
      });
      archive.append(dl.stream, { name: path });
      await entry;
    }
    start();
    for (const dir of tree.emptyDirs) archive.append("", { name: `${dir}/` });
    const note = [
      noteSection(
        "These Google documents are not included, open them in Drive:",
        tree.skippedDocs,
      ),
      noteSection(
        "These files could not be included because they are no longer in Google Drive:",
        missing,
      ),
      noteSection("These files could not be fetched, try again:", unfetched),
    ]
      .filter(Boolean)
      .join("\n");
    if (note)
      archive.append(note, {
        name: dedupeName(
          "missing.txt",
          new Set(tree.entries.map((e) => e.path.toLowerCase())),
        ),
      });
    await archive.finalize();
  }

  /** Resolves the selection under the Files root and lists every file to include, within the caps. */
  private async walk(
    bandId: string,
    idsParam: string | string[] | undefined,
  ): Promise<{ ctx: DriveContext; tree: ZipTree }> {
    // A repeated `ids` query param arrives as an array and is rejected like a bad one.
    const ids =
      typeof idsParam === "string" || idsParam === undefined
        ? [...new Set((idsParam ?? "").split(",").map((s) => s.trim()))].filter(
            Boolean,
          )
        : [];
    if (ids.length === 0 || ids.length > FILES_ZIP_MAX_ITEMS)
      throw new UnprocessableEntityException(
        `Select between 1 and ${FILES_ZIP_MAX_ITEMS} items`,
      );
    if (ids.some((id) => !DRIVE_ID_RE.test(id)))
      throw new UnprocessableEntityException("Invalid item id");
    const ctx = await this.structure.requireContext(bandId);
    const memo = new Map();
    const chains = await Promise.all(
      ids.map((id) =>
        this.structure.ancestry(
          ctx.token,
          id === "root" ? ctx.rootFolderId : id,
          ctx.rootFolderId,
          memo,
        ),
      ),
    );
    if (chains.some((c) => !c)) throw new NotFoundException("File not found");
    const selected = chains.map((c) => c![0]!);

    const tree: ZipTree = {
      entries: [],
      emptyDirs: [],
      skippedDocs: [],
      bytes: 0,
      zipName: zipNameFor(selected, chains as DriveFile[][]),
    };
    const used = new Map<string, Set<string>>();
    const uniqueIn = (dir: string, name: string, folder: boolean): string => {
      const set = used.get(dir) ?? new Set<string>();
      used.set(dir, set);
      const safe = segment(name);
      if (!folder) return dedupeName(safe, set);
      let candidate = safe;
      for (let n = 2; set.has(candidate.toLowerCase()); n++)
        candidate = `${safe} (${n})`;
      set.add(candidate.toLowerCase());
      return candidate;
    };
    let folders = 0;
    const add = async (file: DriveFile, dir: string, depth: number) => {
      const path = dir ? `${dir}/` : "";
      if (isFolder(file)) {
        if (depth >= FILES_ZIP_MAX_DEPTH)
          throw tooLarge("Folders are nested too deeply to zip");
        if (++folders > FILES_ZIP_MAX_FOLDERS)
          throw tooLarge("Too many folders to zip");
        const here = `${path}${uniqueIn(dir, file.name, true)}`;
        const children = (
          await this.structure.callDrive(
            `files zip list fileId=${file.id}`,
            () => this.structure.drive.listChildren(ctx.token, file.id),
          )
        )
          .filter((c) => !c.trashed)
          .sort((a, b) => a.name.localeCompare(b.name));
        const before = tree.entries.length + tree.skippedDocs.length;
        for (const child of children) await add(child, here, depth + 1);
        if (
          tree.entries.length + tree.skippedDocs.length === before &&
          !children.some(isFolder)
        )
          tree.emptyDirs.push(here);
        return;
      }
      const entryPath = `${path}${uniqueIn(dir, file.name, false)}`;
      if (isNativeGoogleMime(file.mimeType)) {
        tree.skippedDocs.push(entryPath);
        return;
      }
      tree.bytes += file.size;
      if (tree.entries.length + 1 > FILES_ZIP_MAX_FILES)
        throw tooLarge(`A zip holds at most ${FILES_ZIP_MAX_FILES} files`);
      if (tree.bytes > FILES_ZIP_MAX_BYTES)
        throw tooLarge("The selection is too large to download as one zip");
      tree.entries.push({ path: entryPath, file });
    };
    for (const file of selected) await add(file, "", 0);
    if (tree.entries.length === 0) {
      throw new UnprocessableEntityException({
        code: FILES_ERROR_CODES.zipEmpty,
        message: "There are no downloadable files in the selection",
      });
    }
    return { ctx, tree };
  }
}
