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
  private readonly ytDlpCommand = 'yt-dlp';

  // Definición explícita de recursos e infraestructura en el entorno de producción Linux
  private readonly ffmpegPath = '/usr/bin/ffmpeg';
  private readonly cookiesPath = '/home/ubuntu/cookies.txt';

  private readonly userAgent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  async downloadAudio(request: DownloadRequestDto): Promise<AudioResponseDto> {
    return this.ejecutarDescarga(request.url, request.quality, 'mp3');
  }

  async downloadVideo(request: DownloadRequestDto): Promise<AudioResponseDto> {
    const resolution = request.quality || '1080';
    return this.ejecutarDescarga(request.url, resolution, 'mp4');
  }

  private async ejecutarDescarga(
    videoUrl: string,
    qualityParam: string,
    format: string,
  ): Promise<AudioResponseDto> {
    this.logger.log(`--- NUEVA SOLICITUD --- URL: ${videoUrl}`);

    // 1. ADQUISICIÓN DE METADATA CON PROTOCOLO SEGURO
    let videoTitle = 'archivo_descargado';
    try {
      videoTitle = await this.getVideoTitle(videoUrl);
    } catch (e) {
      this.logger.warn(
        `⚠️ Error al recuperar la metadata del proveedor: ${e.message}. Usando identificador genérico.`,
      );
    }

    // Sanitización estricta del nombre de archivo para evitar vulnerabilidades de desbordamiento o fallos de escritura
    videoTitle = videoTitle.replace(/[\\/:*?"<>|]/g, '_');
    this.logger.log(`Título consolidado para el cliente: ${videoTitle}`);

    const processId = uuidv4();
    const uniqueFileName = `temp_${processId}.${format}`;
    const tempFilePath = path.join(os.tmpdir(), uniqueFileName);

    const args: string[] = [];

    // --- ENCAPSULAMIENTO DE ARGUMENTOS DE INFRAESTRUCTURA ---
    args.push('--user-agent', this.userAgent);
    args.push('--no-playlist');
    args.push('-o', tempFilePath);
    args.push('--force-overwrites');
    args.push('--no-warnings');

    // Inyección explícita del motor de ejecución de JS, binario de conversión y archivo binario de cookies
    args.push('--js-runtimes', 'node');
    args.push('--ffmpeg-location', this.ffmpegPath);

    if (fs.existsSync(this.cookiesPath)) {
      args.push('--cookies', this.cookiesPath);
    }

    // --- LOGÍSTICA DE CODECS Y FORMATOS ---
    if (format === 'mp3') {
      const bitrate = qualityParam ? `${qualityParam}K` : '192K';
      args.push('-x');
      args.push('--audio-format', 'mp3');
      args.push('--audio-quality', bitrate);
      args.push('--add-metadata');
    } else {
      const res = qualityParam || '1080';
      // Mapeo adaptativo: descarga el mejor flujo de video que cumpla el criterio de resolución
      // y delega de forma asíncrona a FFmpeg la fusión con el flujo de audio óptimo
      args.push('-f', `bestvideo[height<=${res}]+bestaudio/best`);
      args.push('--merge-output-format', 'mp4');
    }

    args.push(videoUrl);

    // 2. INVOCACIÓN DEL SUBPROCESO BINARIO NATIVO
    await this.runSpawn(this.ytDlpCommand, args);

    if (!fs.existsSync(tempFilePath)) {
      throw new InternalServerErrorException(
        'El backend procesó el comando pero el buffer multimedia no consolidó el archivo físico en disco.',
      );
    }

    this.logger.log(
      '✅ Pipeline multimedia finalizado. Transmitiendo flujo binario...',
    );

    // 3. TRANSFERENCIA ASÍNCRONA DE DATOS (STREAM) hacia el Controlador
    const fileStream = fs.createReadStream(tempFilePath);

    // Gestión absoluta de liberación de I/O en disco una vez concluido el pipe de salida web
    fileStream.on('close', () => {
      fs.unlink(tempFilePath, (err) => {
        if (err)
          this.logger.error(
            `Fallo crítico al purgar el buffer temporal del sistema: ${err}`,
          );
      });
    });

    return new AudioResponseDto(
      new StreamableFile(fileStream),
      `${videoTitle}.${format}`,
    );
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
        'node',
        '--ffmpeg-location',
        this.ffmpegPath,
      ];

      if (fs.existsSync(this.cookiesPath)) {
        args.push('--cookies', this.cookiesPath);
      }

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
        // Filtrado de mensajes de la secuencia de descarga estándar para no saturar los descriptores de logs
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
