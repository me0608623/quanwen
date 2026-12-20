import { Body, Controller, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { expect, it } from 'vitest';
import { surveyBody } from './survey-body';

@Controller()
class Echo {
  @Post(['auth/login', 'editor-drafts/new', 'surveys'])
  echo(@Body() data: { title?: string; email?: string }) {
    return { length: data?.title?.length, email: data?.email };
  }
}

@Module({ controllers: [Echo] })
class TestModule {}

it('preserves Nest JSON parsing on login while accepting large editor payloads', async () => {
  const app = await NestFactory.create(TestModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.use(surveyBody);
  await app.init();
  try {
    const client = request(app.getHttpServer());
    const login = await client.post('/api/v1/auth/login').send({ email: 'test@example.org' }).expect(201);
    expect(login.body.email).toBe('test@example.org');
    const large = { title: 'a'.repeat(140000) };
    for (const path of ['editor-drafts/new','surveys']) {
      const result = await client.post('/api/v1/' + path).send(large).expect(201);
      expect(result.body.length).toBe(large.title.length);
    }
    await client.post('/api/v1/auth/login').send(large).expect(413);
  } finally { await app.close(); }
});
