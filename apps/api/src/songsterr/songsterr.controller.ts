import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import {
  songsterrLinkSchema,
  type SongsterrLink,
  type SongsterrVersions,
} from "@greenroom/shared";
import {
  BandMember,
  CurrentMembership,
  type BandMembership,
} from "../bands/index.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { SongsterrService } from "./songsterr.service.js";

@BandMember()
@Controller("bands/:bandId/songs/:songId/songsterr")
export class SongsterrController {
  constructor(private readonly songsterr: SongsterrService) {}

  @Get()
  link(
    @CurrentMembership() m: BandMembership,
    @Param("songId") songId: string,
  ): Promise<SongsterrLink> {
    return this.songsterr.link(m.bandId, songId);
  }

  @Put()
  choose(
    @CurrentMembership() m: BandMembership,
    @Param("songId") songId: string,
    @Body(new ZodPipe(songsterrLinkSchema)) body: { url: string },
  ): Promise<SongsterrLink> {
    return this.songsterr.choose(m.bandId, songId, body.url);
  }

  @Get("versions")
  versions(
    @CurrentMembership() m: BandMembership,
    @Param("songId") songId: string,
  ): Promise<SongsterrVersions> {
    return this.songsterr.versions(m.bandId, songId);
  }
}
