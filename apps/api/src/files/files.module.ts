import { Module } from "@nestjs/common";
import { BandsModule } from "../bands/bands.module.js";
import { MediaModule } from "../media/media.module.js";
import { FilesController } from "./files.controller.js";
import { FilesMoveService } from "./files-move.service.js";
import { FilesTransferController } from "./files-transfer.controller.js";
import { FilesZipService } from "./files-zip.service.js";
import { FilesService } from "./files.service.js";
import { GigFolderLinkService } from "./gig-folder-link.service.js";

// DRIZZLE and the integration adapters are global.
@Module({
  imports: [BandsModule, MediaModule],
  controllers: [FilesController, FilesTransferController],
  providers: [
    FilesService,
    GigFolderLinkService,
    FilesMoveService,
    FilesZipService,
  ],
  exports: [FilesService],
})
export class FilesModule {}
