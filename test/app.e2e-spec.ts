import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('App & Downloads (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/downloads/mp3 (POST) rechaza URLs que no son de YouTube (SSRF)', () => {
    return request(app.getHttpServer())
      .post('/downloads/mp3')
      .send({
        url: 'http://169.254.169.254/latest/meta-data/',
        quality: '128',
      })
      .expect(400);
  });

  it('/downloads/video (POST) rechaza calidades no permitidas', () => {
    return request(app.getHttpServer())
      .post('/downloads/video')
      .send({
        url: 'https://www.youtube.com/watch?v=N4nb6-pHy6k',
        quality: '9999',
      })
      .expect(400);
  });

  it('/downloads/video (POST) rechaza perfiles de X sin /status/', () => {
    return request(app.getHttpServer())
      .post('/downloads/video')
      .send({
        url: 'https://x.com/elonmusk',
        quality: '720',
      })
      .expect(400);
  });
});
