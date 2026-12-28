import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import {
  moveFilesSchema,
  type FilesZipPlan,
  type MoveFiles,
  type MoveFilesResult,
} from "@greenroom/shared";
import { BandMember } from "../bands/index.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { FilesMoveService } from "./files-move.service.js";
import { FilesZipService } from "./files-zip.service.js";

/** Bulk Files actions: move between folders and zip download. */
@BandMember()
@Controller("bands/:bandId")
export class FilesTransferController {
  constructor(
    private readonly mover: FilesMoveService,
    private readonly zipper: FilesZipService,
  ) {}

  @Post("files/items/move")
  @HttpCode(200)
  move(
    @Param("bandId") bandId: string,
    @Body(new ZodPipe(moveFilesSchema)) body: MoveFiles,
  ): Promise<MoveFilesResult> {
    return this.mover.move(bandId, body.ids, body.folderId);
  }

  /** `check=1` answers what the zip would hold as JSON, without streaming it. */
  @Get("files/zip")
  async zip(
    @Param("bandId") bandId: string,
    @Query("ids") ids: string | string[] | undefined,
    @Query("check") check: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    if (check === "1") {
      const plan: FilesZipPlan = await this.zipper.plan(bandId, ids);
      res.json(plan);
      return;
    }
    await this.zipper.stream(bandId, ids, res);
  }
}
