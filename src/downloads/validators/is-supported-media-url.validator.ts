import {
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';

export type MediaPlatform = 'youtube' | 'x';

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const ALLOWED_X_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
]);

const VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{6,}$/;
const YOUTUBE_PATH_REGEX = /^\/(shorts|live|embed|v)\/[A-Za-z0-9_-]{6,}\/?$/;
const YOUTU_BE_PATH_REGEX = /^\/[A-Za-z0-9_-]{6,}\/?$/;
const X_STATUS_PATH_REGEX =
  /^\/(?:[A-Za-z0-9_]{1,30}|i\/web)\/status\/\d{5,25}(?:\/video\/\d+)?\/?$/;

const SCHEME_PREFIX_REGEX = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//;
const PROTOCOL_LESS_MEDIA_REGEX =
  /^(www\.|m\.|music\.|mobile\.)?(youtube\.com|youtu\.be|x\.com|twitter\.com)\//i;

function hasInvalidCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function normalizeMediaUrl(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  if (
    trimmed.length > 0 &&
    !SCHEME_PREFIX_REGEX.test(trimmed) &&
    PROTOCOL_LESS_MEDIA_REGEX.test(trimmed)
  ) {
    return `https://${trimmed}`;
  }

  return trimmed;
}

export function detectMediaPlatform(value: unknown): MediaPlatform | null {
  if (typeof value !== 'string') {
    return null;
  }

  if (value.length === 0 || value.length > 2048) {
    return null;
  }

  if (hasInvalidCharacters(value)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();

  if (ALLOWED_YOUTUBE_HOSTS.has(hostname)) {
    if (hostname === 'youtu.be') {
      return YOUTU_BE_PATH_REGEX.test(parsed.pathname) ? 'youtube' : null;
    }

    if (parsed.pathname === '/watch') {
      const videoId = parsed.searchParams.get('v') ?? '';
      return VIDEO_ID_REGEX.test(videoId) ? 'youtube' : null;
    }

    return YOUTUBE_PATH_REGEX.test(parsed.pathname) ? 'youtube' : null;
  }

  if (ALLOWED_X_HOSTS.has(hostname)) {
    return X_STATUS_PATH_REGEX.test(parsed.pathname) ? 'x' : null;
  }

  return null;
}

export function isValidMediaUrl(value: unknown): boolean {
  return detectMediaPlatform(value) !== null;
}

export function IsSupportedMediaUrl(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isSupportedMediaUrl',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return isValidMediaUrl(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} debe ser una URL válida de YouTube o X (Twitter)`;
        },
      },
    });
  };
}
