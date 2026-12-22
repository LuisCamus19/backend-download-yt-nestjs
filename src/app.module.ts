import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DownloadsModule } from './downloads/downloads.module';

@Module({
  imports: [
    ThrottlerModule.forRoot([
      {
        ttl: Math.max(1_000, Number(process.env.THROTTLE_TTL_MS) || 60_000),
        limit: Math.max(1, Number(process.env.THROTTLE_LIMIT) || 10),
      },
    ]),
    DownloadsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
