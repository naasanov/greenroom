import { Controller, Get, Param } from "@nestjs/common";
import type { SongsterrVersions } from "@greenroom/shared";
import {
  BandMember,
  CurrentMembership,
  type BandMembership,
} from "../bands/index.js";
import { SongsterrService } from "./songsterr.service.js";

@BandMember()
@Controller("bands/:bandId/songs/:songId/songsterr")
export class SongsterrController {
  constructor(private readonly songsterr: SongsterrService) {}

  @Get()
  versions(
    @CurrentMembership() m: BandMembership,
    @Param("songId") songId: string,
  ): Promise<SongsterrVersions> {
    return this.songsterr.versions(m.bandId, songId);
  }
}
