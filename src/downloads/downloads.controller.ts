import {
  Controller,
  Post,
  Body,
  Res,
  BadRequestException,
  InternalServerErrorException,
  StreamableFile,
} from '@nestjs/common';
import { Response } from 'express';
import { DownloadsService } from './downloads.service';
import { DownloadRequestDto } from './dto/download-request.dto';

@Controller('downloads')
export class DownloadsController {
  constructor(private readonly downloadsService: DownloadsService) {}

  @Post('mp3')
  async downloadMp3(
    @Body() request: DownloadRequestDto,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const response = await this.downloadsService.downloadAudio(request);

      const originalFilename = response.filename;
      const encodedFilename = encodeURIComponent(originalFilename).replace(
        /%20/g,
        ' ',
      );

      // ✨ CONTROL BINARIO ABSOLUTO: Inyectamos Content-Length y habilitamos la lectura CORS para Angular
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': response.size,
        'Content-Disposition': `attachment; filename="${encodedFilename}"`,
        'X-Filename': encodedFilename,
        'Access-Control-Expose-Headers':
          'Content-Disposition, X-Filename, Content-Length',
      });

      // Extraemos el stream original interno del StreamableFile de NestJS y lo transmitimos
      const streamableFile = response.file as StreamableFile;
      const readStream = streamableFile.getStream();
      readStream.pipe(res);
    } catch (error) {
      this.handleError(error, res);
    }
  }

  @Post('video')
  async downloadVideo(
    @Body() request: DownloadRequestDto,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const response = await this.downloadsService.downloadVideo(request);

      const originalFilename = response.filename;
      const encodedFilename = encodeURIComponent(originalFilename).replace(
        /%20/g,
        ' ',
      );

      // ✨ CONTROL BINARIO ABSOLUTO: Inyectamos Content-Length y habilitamos la lectura CORS para Angular
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': response.size,
        'Content-Disposition': `attachment; filename="${encodedFilename}"`,
        'X-Filename': encodedFilename,
        'Access-Control-Expose-Headers':
          'Content-Disposition, X-Filename, Content-Length',
      });

      const streamableFile = response.file as StreamableFile;
      const readStream = streamableFile.getStream();
      readStream.pipe(res);
    } catch (error) {
      this.handleError(error, res);
    }
  }

  private handleError(error: any, res: Response) {
    console.error('[Error Crítico Controlador]:', error);

    if (res.headersSent) return;

    if (error.message && error.message.includes('validación')) {
      res.status(400).json({ message: error.message });
      return;
    }

    res.status(500).json({ message: 'Error en el servidor: ' + error.message });
  }
}
