import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  PayloadTooLargeException,
  RequestTimeoutException,
  ServiceUnavailableException,
  StreamableFile,
} from '@nestjs/common';
import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  AudioDownloadRequestDto,
  VideoDownloadRequestDto,
} from './dto/download-request.dto';
import { AudioResponseDto } from './dto/audio-response.dto';
import {
  detectMediaPlatform,
  MediaPlatform,
} from './validators/is-supported-media-url.validator';

function createAbortError(): Error {
  const err = new Error('Solicitud cancelada por el cliente');
  err.name = 'AbortError';
  return err;
}

@Injectable()
export class DownloadsService {
  private readonly logger = new Logger(DownloadsService.name);

  private readonly ytDlpCommand =
    process.env.YTDLP_PATH || '/usr/local/bin/yt-dlp';
  private readonly ffmpegPath = process.env.FFMPEG_PATH ?? '/usr/bin/ffmpeg';
  private readonly denoPath = process.env.DENO_PATH ?? '/usr/local/bin/deno';
  private readonly cookiesPath = process.env.COOKIES_PATH ?? '/etc/cookies.txt';
  private readonly proxyPath =
    process.env.PROXY_URL ?? 'socks5://127.0.0.1:40000';

  private readonly maxConcurrentDownloads = Math.max(
    1,
    Number(process.env.MAX_CONCURRENT_DOWNLOADS) || 2,
  );
  private readonly downloadTimeoutMs = Math.max(
    10_000,
    Number(process.env.YTDLP_TIMEOUT_MS) || 300_000,
  );
  private readonly maxFileSize = process.env.MAX_FILESIZE ?? '500M';
  private readonly userAgent = process.env.USER_AGENT ?? '';

  private activeDownloads = 0;

  async downloadAudio(
    request: AudioDownloadRequestDto,
    signal?: AbortSignal,
  ): Promise<AudioResponseDto> {
    return this.ejecutarDescarga(request.url, request.quality, 'mp3', signal);
  }

  async downloadVideo(
    request: VideoDownloadRequestDto,
    signal?: AbortSignal,
  ): Promise<AudioResponseDto> {
    return this.ejecutarDescarga(request.url, request.quality, 'mp4', signal);
  }

  private async ejecutarDescarga(
    videoUrl: string,
    qualityParam: string,
    format: 'mp3' | 'mp4',
    signal?: AbortSignal,
  ): Promise<AudioResponseDto> {
    if (signal?.aborted) {
      throw createAbortError();
    }

    if (this.activeDownloads >= this.maxConcurrentDownloads) {
      throw new ServiceUnavailableException(
        'El servidor está procesando el máximo de descargas simultáneas. Intenta nuevamente en unos momentos.',
      );
    }

    this.activeDownloads++;
    let workDir: string | undefined;
    let cleaned = false;
    const cleanup = async (): Promise<void> => {
      if (cleaned || !workDir) return;
      cleaned = true;
      try {
        await fs.promises.rm(workDir, { recursive: true, force: true });
      } catch (err) {
        this.logger.error(
          `Fallo al purgar el directorio temporal ${workDir}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    };

    try {
      workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ytconv-'));
      const platform: MediaPlatform =
        detectMediaPlatform(videoUrl) ?? 'youtube';
      this.logger.log(
        `--- NUEVA SOLICITUD [${platform.toUpperCase()}] --- URL: ${videoUrl}`,
      );

      // Solo YouTube requiere cookies de sesión y runtime JS (deno); X público funciona sin ellos
      const tempCookiesPath =
        platform === 'youtube'
          ? await this.prepareTempCookies(workDir)
          : undefined;
      const tempFilePath = path.join(workDir, `output.${format}`);
      const titleFilePath = path.join(workDir, 'title.txt');

      const args: string[] = [
        '--no-playlist',
        '--no-simulate',
        '--print-to-file',
        '%(title)s',
        titleFilePath,
        '-o',
        tempFilePath,
        '--force-overwrites',
        '--no-warnings',
        ...this.buildCommonToolArgs(platform, tempCookiesPath),
      ];

      if (this.userAgent) {
        args.push('--user-agent', this.userAgent);
      }

      if (this.maxFileSize) {
        args.push('--max-filesize', this.maxFileSize);
      }

      if (format === 'mp3') {
        args.push('-x');
        args.push('--audio-format', 'mp3');
        args.push('--audio-quality', `${qualityParam}K`);
        args.push('--add-metadata');
      } else {
        // Priorizar H.264 (avc1) + AAC (mp4a) para máxima compatibilidad (WhatsApp Web, iOS, Windows, macOS)
        args.push(
          '-f',
          `bestvideo[height<=${qualityParam}][vcodec^=avc1]+bestaudio[acodec^=mp4a]/best[height<=${qualityParam}][vcodec^=avc1][acodec^=mp4a]/bestvideo[height<=${qualityParam}]+bestaudio[ext=m4a]/best[height<=${qualityParam}]/best`,
        );
        args.push('-S', 'vcodec:h264,acodec:aac,ext:mp4:m4a');
        args.push('--merge-output-format', 'mp4');
        args.push('--remux-video', 'mp4');
        args.push('--postprocessor-args', 'Merger+ffmpeg:-movflags +faststart');
      }

      // Separador '--' para impedir que la URL pueda interpretarse como opción de yt-dlp
      args.push('--', videoUrl);

      let stdout = '';
      let stderr = '';
      try {
        const result = await this.runSpawn(
          this.ytDlpCommand,
          args,
          this.downloadTimeoutMs,
          signal,
        );
        stdout = result.stdout;
        stderr = result.stderr;
      } catch (spawnError) {
        if (platform === 'x' && spawnError instanceof Error) {
          this.rethrowMappedXError(spawnError);
        }
        throw spawnError;
      }

      if (!fs.existsSync(tempFilePath)) {
        const combinedOutput = `${stdout}\n${stderr}`;
        if (
          /max-filesize|File is larger than max-filesize/i.test(combinedOutput)
        ) {
          throw new PayloadTooLargeException(
            `El archivo excede el tamaño máximo permitido (${this.maxFileSize}).`,
          );
        }
        throw new InternalServerErrorException(
          'El backend procesó el comando pero el archivo multimedia no se generó en disco.',
        );
      }

      const videoTitle = await this.readTitleFromFile(titleFilePath);
      this.logger.log(`Título consolidado para el cliente: ${videoTitle}`);

      const fileStats = await fs.promises.stat(tempFilePath);
      const fileSizeInBytes = fileStats.size;
      this.logger.log(
        `Tamaño medido del buffer consolidado: ${fileSizeInBytes} bytes`,
      );
      this.logger.log(
        '✅ Pipeline multimedia finalizado. Transmitiendo flujo binario...',
      );

      const fileStream = fs.createReadStream(tempFilePath);

      return new AudioResponseDto(
        new StreamableFile(fileStream),
        `${videoTitle}.${format}`,
        fileSizeInBytes,
        cleanup,
      );
    } catch (error) {
      await cleanup();
      throw error;
    } finally {
      this.activeDownloads = Math.max(0, this.activeDownloads - 1);
    }
  }

  private rethrowMappedXError(error: Error): void {
    const msg = error.message;
    if (/No video could be found in this tweet/i.test(msg)) {
      throw new BadRequestException(
        'Esta publicación de X no contiene un video descargable.',
      );
    }
    if (
      /NSFW tweet requires authentication|protected|age-restricted|login|suspended|No status found|status code 404/i.test(
        msg,
      )
    ) {
      throw new BadRequestException(
        'No se pudo descargar esta publicación de X (puede ser privada, eliminada o requerir inicio de sesión/+18).',
      );
    }
  }

  private buildCommonToolArgs(
    platform: MediaPlatform,
    tempCookiesPath?: string,
  ): string[] {
    const args: string[] = [];

    if (platform === 'youtube' && this.denoPath) {
      args.push('--js-runtimes', `deno:${this.denoPath}`);
    }
    if (this.ffmpegPath) {
      args.push('--ffmpeg-location', this.ffmpegPath);
    }
    if (this.proxyPath) {
      args.push('--proxy', this.proxyPath);
    }
    if (platform === 'youtube' && tempCookiesPath) {
      args.push('--cookies', tempCookiesPath);
    }

    return args;
  }

  private async prepareTempCookies(
    workDir: string,
  ): Promise<string | undefined> {
    if (!this.cookiesPath) {
      return undefined;
    }

    if (!fs.existsSync(this.cookiesPath)) {
      this.logger.warn(
        `Archivo de cookies no encontrado en ${this.cookiesPath}. Continuando sin cookies.`,
      );
      return undefined;
    }

    const tempCookiesPath = path.join(workDir, 'cookies.txt');
    await fs.promises.copyFile(this.cookiesPath, tempCookiesPath);
    await fs.promises.chmod(tempCookiesPath, 0o600);
    return tempCookiesPath;
  }

  private async readTitleFromFile(titleFilePath: string): Promise<string> {
    try {
      const content = await fs.promises.readFile(titleFilePath, 'utf8');
      const firstLine = content.split(/\r?\n/)[0] ?? '';
      const sanitized = this.sanitizeFilename(firstLine);
      return sanitized || 'archivo_descargado';
    } catch {
      this.logger.warn(
        'No se pudo leer el archivo de título generado por yt-dlp. Usando identificador genérico.',
      );
      return 'archivo_descargado';
    }
  }

  private sanitizeFilename(rawTitle: string): string {
    let cleanedTitle = '';
    for (let i = 0; i < rawTitle.length; i++) {
      const code = rawTitle.charCodeAt(i);
      cleanedTitle += code < 0x20 || code === 0x7f ? ' ' : rawTitle[i];
    }

    return cleanedTitle
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
  }

  private terminateChild(child: ChildProcess): void {
    if (child.exitCode !== null || child.killed) {
      return;
    }

    child.kill('SIGTERM');
    const forceKillTimer = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    }, 5_000);
    forceKillTimer.unref();
  }

  private runSpawn(
    command: string,
    args: string[],
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }

      this.logger.debug(
        'Inicializando proceso aislado del motor multimedia...',
      );

      const child = spawn(command, args);
      let stdoutOutput = '';
      let errorOutput = '';
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onAbort);
        fn();
      };

      const onAbort = () => {
        this.logger.warn(
          'Cliente desconectado; terminando subproceso de yt-dlp...',
        );
        this.terminateChild(child);
        finish(() => reject(createAbortError()));
      };

      const timeoutId = setTimeout(() => {
        this.logger.warn(
          `Timeout de ${timeoutMs}ms excedido; terminando subproceso de yt-dlp...`,
        );
        this.terminateChild(child);
        finish(() =>
          reject(
            new RequestTimeoutException(
              'Tiempo de espera agotado al procesar la descarga.',
            ),
          ),
        );
      }, timeoutMs);

      signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout.on('data', (data: Buffer) => {
        stdoutOutput += data.toString();
      });

      child.stderr.on('data', (data: Buffer) => {
        const msg = data.toString();
        if (
          !msg.includes('[download]') &&
          !msg.includes('ETA') &&
          !msg.includes('frame')
        ) {
          errorOutput += msg;
          this.logger.error(`[Motor Multimedia Log]: ${msg.trim()}`);
        }
      });

      child.on('error', (err) => {
        finish(() =>
          reject(
            new InternalServerErrorException(
              `No se pudo iniciar el motor multimedia: ${err.message}`,
            ),
          ),
        );
      });

      child.on('close', (code) => {
        finish(() => {
          if (code === 0) {
            resolve({ stdout: stdoutOutput, stderr: errorOutput });
          } else {
            reject(
              new Error(
                `El subproceso multimedia finalizó con código ${code}${errorOutput ? `: ${errorOutput.trim()}` : ''}`,
              ),
            );
          }
        });
      });
    });
  }
}
