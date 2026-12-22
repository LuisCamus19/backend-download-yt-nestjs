import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AudioDownloadRequestDto,
  VideoDownloadRequestDto,
} from '../dto/download-request.dto';
import {
  detectMediaPlatform,
  isValidMediaUrl,
  normalizeMediaUrl,
} from './is-supported-media-url.validator';

describe('Supported Media URL validator & DTOs (YouTube + X)', () => {
  describe('detectMediaPlatform / normalizeMediaUrl', () => {
    it.each([
      'https://www.youtube.com/watch?v=s_PPyBDU6Yo&t=6s',
      'https://youtube.com/watch?v=N4nb6-pHy6k',
      'https://m.youtube.com/watch?v=N4nb6-pHy6k',
      'https://music.youtube.com/watch?v=N4nb6-pHy6k',
      'https://www.youtube.com/shorts/abcdef12345',
      'https://www.youtube.com/live/abcdef12345',
      'https://www.youtube.com/embed/abcdef12345',
      'https://youtu.be/N4nb6-pHy6k?si=test123',
      'http://youtu.be/N4nb6-pHy6k',
    ])('detecta YouTube para URL válida: %s', (url) => {
      expect(detectMediaPlatform(url)).toBe('youtube');
      expect(isValidMediaUrl(url)).toBe(true);
    });

    it.each([
      'https://x.com/usuario_1/status/1890123456789012345',
      'https://www.x.com/usuario/status/1890123456789012345?s=20&t=abc',
      'https://mobile.x.com/usuario/status/1890123456789012345/video/1',
      'https://twitter.com/jack/status/200000',
      'https://x.com/i/status/1890123456789012345',
      'https://x.com/i/web/status/1890123456789012345',
    ])('detecta X para URL válida: %s', (url) => {
      expect(detectMediaPlatform(url)).toBe('x');
      expect(isValidMediaUrl(url)).toBe(true);
    });

    it('normaliza URLs sin esquema de YouTube y X agregando https://', () => {
      const yt = normalizeMediaUrl('  www.youtube.com/watch?v=N4nb6-pHy6k  ');
      expect(yt).toBe('https://www.youtube.com/watch?v=N4nb6-pHy6k');
      expect(detectMediaPlatform(yt)).toBe('youtube');

      const x = normalizeMediaUrl('x.com/user/status/1890123456789012345');
      expect(x).toBe('https://x.com/user/status/1890123456789012345');
      expect(detectMediaPlatform(x)).toBe('x');
    });

    it.each([
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:3000/downloads/mp3',
      'ftp://www.youtube.com/watch?v=N4nb6-pHy6k',
      'file:///etc/cookies.txt',
      'https://youtube.com.evil.com/watch?v=N4nb6-pHy6k',
      'https://x.com.evil.com/user/status/1890123456789012345',
      'https://youtube.com@evil.com/watch?v=N4nb6-pHy6k',
      'https://www.youtube.com:8080/watch?v=N4nb6-pHy6k',
      'https://www.youtube.com/about',
      'https://www.youtube.com/watch?v=',
      'https://x.com/elonmusk',
      'https://x.com/home',
      'https://x.com/user/status/notanumber',
      'https://instagram.com/reel/abc12345/',
      '--exec=id',
      'https://www.youtube.com/watch?v=N4nb6-pHy6k\n--exec',
      '',
    ])('rechaza URL peligrosa, no soportada o inválida: %s', (url) => {
      expect(isValidMediaUrl(normalizeMediaUrl(url))).toBe(false);
    });
  });

  describe('AudioDownloadRequestDto', () => {
    it('acepta calidades de audio permitidas con enlaces de YouTube y X', async () => {
      const dto = plainToInstance(AudioDownloadRequestDto, {
        url: 'https://x.com/user/status/1890123456789012345',
        quality: '320',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rechaza calidades de audio fuera de la lista blanca', async () => {
      const dto = plainToInstance(AudioDownloadRequestDto, {
        url: 'https://www.youtube.com/watch?v=N4nb6-pHy6k',
        quality: '1080',
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('quality');
    });
  });

  describe('VideoDownloadRequestDto', () => {
    it('acepta resoluciones de video permitidas', async () => {
      const dto = plainToInstance(VideoDownloadRequestDto, {
        url: 'https://youtu.be/N4nb6-pHy6k',
        quality: '1080',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rechaza intentos de inyección en quality', async () => {
      const dto = plainToInstance(VideoDownloadRequestDto, {
        url: 'https://youtu.be/N4nb6-pHy6k',
        quality: '1080]+bestaudio --exec id',
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('quality');
    });
  });
});
