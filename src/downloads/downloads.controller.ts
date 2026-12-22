import {
  Controller,
  Post,
  Body,
  Res,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { DownloadsService } from './downloads.service';
import {
  AudioDownloadRequestDto,
  VideoDownloadRequestDto,
} from './dto/download-request.dto';
import { AudioResponseDto } from './dto/audio-response.dto';

@Controller('downloads')
export class DownloadsController {
  private readonly logger = new Logger(DownloadsController.name);

  constructor(private readonly downloadsService: DownloadsService) {}

  @Post('mp3')
  async downloadMp3(
    @Body() request: AudioDownloadRequestDto,
    @Res() res: Response,
  ): Promise<void> {
    const abortController = this.createRequestAbortController(res);
    try {
      const response = await this.downloadsService.downloadAudio(
        request,
        abortController.signal,
      );
      this.streamResponse(response, 'audio/mpeg', res);
    } catch (error) {
      this.handleError(error, res, abortController.signal.aborted);
    }
  }

  @Post('video')
  async downloadVideo(
    @Body() request: VideoDownloadRequestDto,
    @Res() res: Response,
  ): Promise<void> {
    const abortController = this.createRequestAbortController(res);
    try {
      const response = await this.downloadsService.downloadVideo(
        request,
        abortController.signal,
      );
      this.streamResponse(response, 'video/mp4', res);
    } catch (error) {
      this.handleError(error, res, abortController.signal.aborted);
    }
  }

  private createRequestAbortController(res: Response): AbortController {
    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });
    return abortController;
  }

  private streamResponse(
    response: AudioResponseDto,
    contentType: string,
    res: Response,
  ): void {
    const encodedFilename = encodeURIComponent(response.filename).replace(
      /%20/g,
      ' ',
    );
    const rfc5987Filename = encodeURIComponent(response.filename);
    const asciiFallback = response.filename.replace(
      /["\\\r\n]|[^\x20-\x7e]/g,
      '_',
    );

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': response.size,
      'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987Filename}`,
      'X-Filename': encodedFilename,
      'Access-Control-Expose-Headers':
        'Content-Disposition, X-Filename, Content-Length',
    });

    const readStream = response.file.getStream();

    const triggerCleanup = () => {
      void response.cleanup();
    };

    readStream.on('close', triggerCleanup);

    readStream.on('error', (err) => {
      this.logger.error(
        `Error al transmitir flujo multimedia: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (!res.headersSent) {
        res
          .status(500)
          .json({ message: 'Error interno al transmitir el archivo.' });
      } else {
        res.destroy();
      }
      triggerCleanup();
    });

    res.on('close', () => {
      if (!res.writableEnded) {
        readStream.destroy();
      }
      triggerCleanup();
    });

    readStream.pipe(res);
  }

  private handleError(error: unknown, res: Response, aborted: boolean): void {
    if (aborted || (error instanceof Error && error.name === 'AbortError')) {
      this.logger.warn(
        'Descarga cancelada porque el cliente cerró la conexión.',
      );
      return;
    }

    if (res.headersSent) {
      return;
    }

    if (error instanceof HttpException) {
      const status = error.getStatus();
      const body = error.getResponse();
      res
        .status(status)
        .json(typeof body === 'string' ? { message: body } : body);
      return;
    }

    this.logger.error(
      '[Error Crítico Controlador]',
      error instanceof Error ? error.stack : JSON.stringify(error),
    );

    res.status(500).json({
      message: 'Error interno al procesar la descarga.',
    });
  }
}
