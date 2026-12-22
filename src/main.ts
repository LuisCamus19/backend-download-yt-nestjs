import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  const trustProxy = process.env.TRUST_PROXY ?? '1';
  app.set(
    'trust proxy',
    trustProxy === 'true' ? true : Number(trustProxy) || 0,
  );

  const rawCorsOrigins = process.env.CORS_ORIGINS ?? '';
  const allowedOrigins = rawCorsOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (allowedOrigins.length === 0) {
    logger.warn(
      'CORS_ORIGINS no está definido. Permitiendo cualquier origen temporalmente; configúralo en producción (ej. CORS_ORIGINS=https://tu-frontend.vercel.app).',
    );
  }

  app.enableCors({
    origin:
      allowedOrigins.length > 0
        ? (
            origin: string | undefined,
            callback: (err: Error | null, allow?: boolean) => void,
          ) => {
            if (!origin || allowedOrigins.includes(origin)) {
              callback(null, true);
              return;
            }
            logger.warn(`Solicitud bloqueada por CORS desde origen: ${origin}`);
            callback(null, false);
          }
        : true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    allowedHeaders: 'Content-Type, Accept',
    exposedHeaders: ['Content-Disposition', 'X-Filename', 'Content-Length'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);
  logger.log(`Servidor escuchando en el puerto ${port}`);
}

void bootstrap();
