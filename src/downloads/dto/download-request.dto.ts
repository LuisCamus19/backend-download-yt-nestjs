import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import {
  IsSupportedMediaUrl,
  normalizeMediaUrl,
} from '../validators/is-supported-media-url.validator';

export const ALLOWED_AUDIO_QUALITIES = ['64', '128', '192', '320'] as const;
export const ALLOWED_VIDEO_QUALITIES = ['360', '480', '720', '1080'] as const;

export type AudioQuality = (typeof ALLOWED_AUDIO_QUALITIES)[number];
export type VideoQuality = (typeof ALLOWED_VIDEO_QUALITIES)[number];

export class DownloadRequestDto {
  @Transform(({ value }) => normalizeMediaUrl(value))
  @IsNotEmpty({ message: 'La URL no puede estar vacía' })
  @IsSupportedMediaUrl({
    message: 'Debe ser una URL válida de YouTube o X (Twitter)',
  })
  url: string;
}

export class AudioDownloadRequestDto extends DownloadRequestDto {
  @IsString({ message: 'La calidad debe ser una cadena de texto' })
  @IsIn(ALLOWED_AUDIO_QUALITIES, {
    message: `Calidad de audio no permitida. Valores válidos: ${ALLOWED_AUDIO_QUALITIES.join(', ')}`,
  })
  quality: AudioQuality;
}

export class VideoDownloadRequestDto extends DownloadRequestDto {
  @IsString({ message: 'La calidad debe ser una cadena de texto' })
  @IsIn(ALLOWED_VIDEO_QUALITIES, {
    message: `Resolución de video no permitida. Valores válidos: ${ALLOWED_VIDEO_QUALITIES.join(', ')}`,
  })
  quality: VideoQuality;
}
