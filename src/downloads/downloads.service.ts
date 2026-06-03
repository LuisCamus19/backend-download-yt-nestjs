import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { v4 as uuidv4 } from 'uuid';
import { DownloadRequestDto } from './dto/download-request.dto';
import { AudioResponseDto } from './dto/audio-response.dto';
import { StreamableFile } from '@nestjs/common';

@Injectable()
export class DownloadsService {
  private readonly logger = new Logger(DownloadsService.name);

  private readonly ytDlpCommand = '/usr/local/bin/yt-dlp';
  private readonly ffmpegPath = '/usr/bin/ffmpeg';
  private readonly denoPath = '/usr/local/bin/deno';
  private readonly cookiesPath = '/etc/cookies.txt';
  private readonly proxyPath = 'socks5://127.0.0.1:40000';

  private readonly userAgent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  async downloadAudio(
    request: DownloadRequestDto,
  ): Promise<AudioResponseDto & { size: number }> {
    return this.ejecutarDescarga(request.url, request.quality, 'mp3');
  }

  async downloadVideo(
    request: DownloadRequestDto,
  ): Promise<AudioResponseDto & { size: number }> {
    const resolution = request.quality || '1080';
    return this.ejecutarDescarga(request.url, resolution, 'mp4');
  }

  private async ejecutarDescarga(
    videoUrl: string,
    qualityParam: string,
    format: string,
  ): Promise<AudioResponseDto & { size: number }> {
    this.logger.log(`--- NUEVA SOLICITUD --- URL: ${videoUrl}`);

    let videoTitle = 'archivo_descargado';
    try {
      videoTitle = await this.getVideoTitle(videoUrl);
    } catch (e) {
      this.logger.warn(
        `⚠️ Error al recuperar la metadata del proveedor: ${e.message}. Usando identificador genérico.`,
      );
    }

    videoTitle = videoTitle.replace(/[\\/:*?"<>|]/g, '_');
    this.logger.log(`Título consolidado para el cliente: ${videoTitle}`);

    const processId = uuidv4();
    const uniqueFileName = `temp_${processId}.${format}`;
    const tempFilePath = path.join(os.tmpdir(), uniqueFileName);

    const args: string[] = [];

    args.push('--user-agent', this.userAgent);
    args.push('--no-playlist');
    args.push('-o', tempFilePath);
    args.push('--force-overwrites');
    args.push('--no-warnings');

    args.push('--js-runtimes', 'deno:/usr/local/bin/deno');
    args.push('--ffmpeg-location', '/usr/bin/ffmpeg');
    args.push('--proxy', 'socks5://127.0.0.1:40000');
    args.push('--cookies', '/etc/cookies.txt');

    if (format === 'mp3') {
      const bitrate = qualityParam ? `${qualityParam}K` : '192K';
      args.push('-x');
      args.push('--audio-format', 'mp3');
      args.push('--audio-quality', bitrate);
      args.push('--add-metadata');
    } else {
      const res = qualityParam || '1080';
      args.push('-f', `bestvideo[height<=${res}]+bestaudio/best`);
      args.push('--merge-output-format', 'mp4');
      args.push(
        '--postprocessor-args',
        'ExtractAudio+ffmpeg_merger:-c:a aac -b:a 192k',
      );
    }

    args.push(videoUrl);

    await this.runSpawn(this.ytDlpCommand, args);

    if (!fs.existsSync(tempFilePath)) {
      throw new InternalServerErrorException(
        'El backend procesó el comando pero el buffer multimedia no consolidó el archivo físico en disco.',
      );
    }

    // ✨ PASO CLAVE: Interrogar al sistema de archivos el peso exacto en bytes del archivo final multiplexado
    const fileStats = fs.statSync(tempFilePath);
    const fileSizeInBytes = fileStats.size;
    this.logger.log(
      `Tamaño medido del buffer consolidado: ${fileSizeInBytes} bytes`,
    );

    this.logger.log(
      '✅ Pipeline multimedia finalizado. Transmitiendo flujo binario...',
    );

    const fileStream = fs.createReadStream(tempFilePath);

    fileStream.on('close', () => {
      fs.unlink(tempFilePath, (err) => {
        if (err)
          this.logger.error(
            `Fallo crítico al purgar el buffer temporal del sistema: ${err}`,
          );
      });
    });

    const responseDto = new AudioResponseDto(
      new StreamableFile(fileStream),
      `download.${format}`,
    );

    // Retornamos el objeto inyectándole el título sanitizado real y el peso en bytes medido
    return {
      file: responseDto.file,
      filename: `${videoTitle}.${format}`,
      size: fileSizeInBytes,
    };
  }

  private getVideoTitle(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const args = [
        '--get-title',
        '--no-warnings',
        '--no-playlist',
        '--user-agent',
        this.userAgent,
        '--js-runtimes',
        'deno:/usr/local/bin/deno',
        '--ffmpeg-location',
        '/usr/bin/ffmpeg',
        '--proxy',
        'socks5://127.0.0.1:40000',
        '--cookies',
        '/etc/cookies.txt',
      ];

      args.push(url);

      const child = spawn(this.ytDlpCommand, args);

      let output = '';
      let errorOutput = '';

      child.stdout.on('data', (data) => {
        output += data.toString();
      });

      child.stderr.on('data', (data) => {
        errorOutput += data.toString();
      });

      child.on('close', (code) => {
        if (code === 0) {
          resolve(output.trim());
        } else {
          reject(
            new Error(
              `Ocurrió una excepción al interrogar la metadata del video (Código ${code}): ${errorOutput}`,
            ),
          );
        }
      });
    });
  }

  private runSpawn(command: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      this.logger.debug(
        `Inicializando proceso aislado del motor multimedia...`,
      );

      const child = spawn(command, args);

      child.stderr.on('data', (data) => {
        const msg = data.toString();
        if (
          !msg.includes('[download]') &&
          !msg.includes('ETA') &&
          !msg.includes('frame')
        ) {
          console.error(`[Motor Multimedia Log]: ${msg}`);
        }
      });

      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              `El subproceso hijo nativo de Linux reportó una salida anómala con código: ${code}`,
            ),
          );
        }
      });
    });
  }
}
