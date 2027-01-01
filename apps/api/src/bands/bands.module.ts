import { Module } from "@nestjs/common";
import { BandAdminGuard, BandMemberGuard } from "./band-access.js";
import {
  BandsController,
  InvitesController,
  MyCurrentBandController,
  MyInstrumentsController,
} from "./bands.controller.js";
import { BandsService } from "./bands.service.js";
import { ThirdPartyLookupsService } from "./third-party-lookups.service.js";

@Module({
  controllers: [
    BandsController,
    InvitesController,
    MyCurrentBandController,
    MyInstrumentsController,
  ],
  providers: [
    BandsService,
    ThirdPartyLookupsService,
    BandMemberGuard,
    BandAdminGuard,
  ],
  exports: [
    BandsService,
    ThirdPartyLookupsService,
    BandMemberGuard,
    BandAdminGuard,
  ],
})
export class BandsModule {}
