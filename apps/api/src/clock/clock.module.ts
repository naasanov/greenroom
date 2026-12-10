import { Global, Module } from "@nestjs/common";
import { Clock, clock } from "./clock.js";

// Provides the process-wide instance so injected code shares it with plain imports.
@Global()
@Module({
  providers: [{ provide: Clock, useValue: clock }],
  exports: [Clock],
})
export class ClockModule {}
