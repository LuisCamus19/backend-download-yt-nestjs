import { StreamableFile } from '@nestjs/common';

export class AudioResponseDto {
  file: StreamableFile;
  filename: string;
  size: number;
  cleanup: () => Promise<void>;

  constructor(
    file: StreamableFile,
    filename: string,
    size: number,
    cleanup: () => Promise<void>,
  ) {
    this.file = file;
    this.filename = filename;
    this.size = size;
    this.cleanup = cleanup;
  }
}
