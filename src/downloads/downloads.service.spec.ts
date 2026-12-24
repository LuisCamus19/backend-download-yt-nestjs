import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  BadRequestException,
  InternalServerErrorException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DownloadsService } from './downloads.service';

describe('DownloadsService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('rechaza inmediatamente cuando la señal ya fue abortada', async () => {
    const service = new DownloadsService();
    const controller = new AbortController();
    controller.abort();

    await expect(
      service.downloadAudio(
        {
          url: 'https://www.youtube.com/watch?v=N4nb6-pHy6k',
          quality: '128',
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rechaza con 503 cuando se alcanza el límite de descargas simultáneas', async () => {
    process.env.MAX_CONCURRENT_DOWNLOADS = '1';
    const service = new DownloadsService();

    // Simular una descarga activa ocupando el único slot
    (service as unknown as { activeDownloads: number }).activeDownloads = 1;

    await expect(
      service.downloadVideo({
        url: 'https://www.youtube.com/watch?v=N4nb6-pHy6k',
        quality: '720',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('limpia el directorio temporal y libera el slot si el binario yt-dlp no existe', async () => {
    const tempCookiesDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'ytconv-test-cookies-'),
    );
    const sourceCookies = path.join(tempCookiesDir, 'cookies.txt');
    await fs.promises.writeFile(sourceCookies, '# Netscape HTTP Cookie File\n');

    process.env.YTDLP_PATH = '/ruta/inexistente/yt-dlp-fake';
    process.env.COOKIES_PATH = sourceCookies;
    process.env.PROXY_URL = '';
    process.env.MAX_CONCURRENT_DOWNLOADS = '1';

    const mkdtempSpy = jest.spyOn(fs.promises, 'mkdtemp');
    const service = new DownloadsService();

    try {
      await expect(
        service.downloadAudio({
          url: 'https://www.youtube.com/watch?v=N4nb6-pHy6k',
          quality: '128',
        }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);

      // El slot de concurrencia debe haberse liberado
      expect(
        (service as unknown as { activeDownloads: number }).activeDownloads,
      ).toBe(0);

      // El directorio temporal de la petición debe haber sido eliminado
      const createdWorkDir = (await mkdtempSpy.mock.results[0].value) as string;
      expect(fs.existsSync(createdWorkDir)).toBe(false);

      // El archivo original de cookies permanece intacto
      expect(fs.existsSync(sourceCookies)).toBe(true);
    } finally {
      await fs.promises.rm(tempCookiesDir, { recursive: true, force: true });
    }
  });

  it('extrae el título en una sola ejecución usando --print-to-file y limpia al terminar', async () => {
    const tempDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'ytconv-fakebin-'),
    );
    const fakeYtDlp = path.join(tempDir, 'fake-yt-dlp.sh');

    // Script que simula yt-dlp: lee -o y --print-to-file de los args y genera ambos archivos
    await fs.promises.writeFile(
      fakeYtDlp,
      [
        '#!/usr/bin/env bash',
        'set -e',
        'OUT=""',
        'TITLE_FILE=""',
        'while [[ $# -gt 0 ]]; do',
        '  case "$1" in',
        '    -o) OUT="$2"; shift 2 ;;',
        '    --print-to-file) TITLE_FILE="$3"; shift 3 ;;',
        '    *) shift ;;',
        '  esac',
        'done',
        'printf "Video: Prueba / Especial?\\n" > "$TITLE_FILE"',
        'printf "FAKE_MP3_CONTENT" > "$OUT"',
      ].join('\n'),
      { mode: 0o755 },
    );

    process.env.YTDLP_PATH = fakeYtDlp;
    process.env.COOKIES_PATH = '';
    process.env.PROXY_URL = '';
    process.env.DENO_PATH = '';
    process.env.FFMPEG_PATH = '';

    const service = new DownloadsService();

    try {
      const result = await service.downloadAudio({
        url: 'https://www.youtube.com/watch?v=N4nb6-pHy6k',
        quality: '128',
      });

      expect(result.filename).toBe('Video_ Prueba _ Especial_.mp3');
      expect(result.size).toBe(Buffer.byteLength('FAKE_MP3_CONTENT'));

      // Cerrar stream y ejecutar limpieza
      result.file.getStream().destroy();
      await result.cleanup();
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('devuelve 413 (PayloadTooLargeException) si yt-dlp omite el archivo por superar MAX_FILESIZE', async () => {
    const tempDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'ytconv-fakebin-size-'),
    );
    const fakeYtDlp = path.join(tempDir, 'fake-yt-dlp-large.sh');

    await fs.promises.writeFile(
      fakeYtDlp,
      [
        '#!/usr/bin/env bash',
        'echo "[download] File is larger than max-filesize (600000000 > 524288000). Aborting."',
        'exit 0',
      ].join('\n'),
      { mode: 0o755 },
    );

    process.env.YTDLP_PATH = fakeYtDlp;
    process.env.COOKIES_PATH = '';
    process.env.PROXY_URL = '';
    process.env.DENO_PATH = '';
    process.env.FFMPEG_PATH = '';
    process.env.MAX_FILESIZE = '500M';

    const service = new DownloadsService();

    try {
      await expect(
        service.downloadVideo({
          url: 'https://www.youtube.com/watch?v=N4nb6-pHy6k',
          quality: '1080',
        }),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('para X (Twitter) NO pasa --cookies ni --js-runtimes aunque estén configurados', async () => {
    const tempDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'ytconv-fakebin-x-'),
    );
    const fakeYtDlp = path.join(tempDir, 'fake-yt-dlp-x.sh');
    const fakeCookies = path.join(tempDir, 'cookies.txt');
    const capturedArgsFile = path.join(tempDir, 'args.txt');

    await fs.promises.writeFile(fakeCookies, '# Netscape HTTP Cookie File\n');
    await fs.promises.writeFile(
      fakeYtDlp,
      [
        '#!/usr/bin/env bash',
        'set -e',
        `printf "%s\\n" "$@" > "${capturedArgsFile}"`,
        'OUT=""',
        'TITLE_FILE=""',
        'while [[ $# -gt 0 ]]; do',
        '  case "$1" in',
        '    -o) OUT="$2"; shift 2 ;;',
        '    --print-to-file) TITLE_FILE="$3"; shift 3 ;;',
        '    *) shift ;;',
        '  esac',
        'done',
        'printf "Tweet con video genial\\n" > "$TITLE_FILE"',
        'printf "FAKE_MP4" > "$OUT"',
      ].join('\n'),
      { mode: 0o755 },
    );

    process.env.YTDLP_PATH = fakeYtDlp;
    process.env.COOKIES_PATH = fakeCookies;
    process.env.DENO_PATH = '/usr/bin/deno';
    process.env.PROXY_URL = '';
    process.env.FFMPEG_PATH = '';

    const service = new DownloadsService();

    try {
      const result = await service.downloadVideo({
        url: 'https://x.com/user/status/1890123456789012345',
        quality: '720',
      });

      const capturedArgs = await fs.promises.readFile(capturedArgsFile, 'utf8');
      expect(capturedArgs).not.toContain('--cookies');
      expect(capturedArgs).not.toContain('--js-runtimes');
      expect(capturedArgs).toContain('vcodec^=avc1');
      expect(capturedArgs).toContain('acodec^=mp4a');
      expect(capturedArgs).toContain('--remux-video');
      expect(capturedArgs).toContain('Merger+ffmpeg:-movflags +faststart');
      expect(result.filename).toBe('Tweet con video genial.mp4');

      result.file.getStream().destroy();
      await result.cleanup();
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('devuelve 400 claro cuando una publicación de X no tiene video descargable', async () => {
    const tempDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'ytconv-fakebin-xerr-'),
    );
    const fakeYtDlp = path.join(tempDir, 'fake-yt-dlp-xerr.sh');

    await fs.promises.writeFile(
      fakeYtDlp,
      [
        '#!/usr/bin/env bash',
        'echo "ERROR: [twitter] 1890123456789012345: No video could be found in this tweet" >&2',
        'exit 1',
      ].join('\n'),
      { mode: 0o755 },
    );

    process.env.YTDLP_PATH = fakeYtDlp;
    process.env.COOKIES_PATH = '';
    process.env.PROXY_URL = '';
    process.env.DENO_PATH = '';
    process.env.FFMPEG_PATH = '';

    const service = new DownloadsService();

    try {
      await expect(
        service.downloadVideo({
          url: 'https://x.com/user/status/1890123456789012345',
          quality: '720',
        }),
      ).rejects.toThrow(BadRequestException);
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    }
  });
});
