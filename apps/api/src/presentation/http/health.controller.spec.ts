import { describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';

import { UserRole } from '../../domain';
import { ROLES_KEY } from './decorators/roles.decorator';
import { HealthController } from './health.controller';

type Query = (sql: string) => Promise<unknown[]>;

const controllerWith = (query: Query, env = 'production') =>
  new HealthController(
    { query } as unknown as DataSource,
    { get: () => env } as unknown as ConfigService,
  );

describe('HealthController', () => {
  it('reports ready only after PostgreSQL answers', async () => {
    const query = jest.fn<Query>(() => Promise.resolve([{ '?column?': 1 }]));

    const result = await controllerWith(query).check();

    expect(query).toHaveBeenCalledWith('SELECT 1');
    expect(result.status).toBe('ok');
    expect(Number.isNaN(Date.parse(result.checkedAt))).toBe(false);
  });

  it('reports unavailable when PostgreSQL cannot answer', async () => {
    const down: Query = () => Promise.reject(new Error('database down'));

    await expect(controllerWith(down).check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  describe('backup', () => {
    const lastGoodAt = new Date('2026-12-23T21:07:00Z');
    const late: Query = () => Promise.resolve([{ lastGoodAt, late: true }]);

    it('says when the nightly backup is late, and since when', async () => {
      await expect(controllerWith(late).backup()).resolves.toEqual({
        lastGoodAt,
        late: true,
      });
    });

    it('is never late where no nightly backup runs', async () => {
      const status = await controllerWith(late, 'development').backup();
      expect(status.late).toBe(false);
    });

    it('answers administrators only', () => {
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          // By descriptor: only its metadata is read, never called unbound.
          Object.getOwnPropertyDescriptor(HealthController.prototype, 'backup')
            ?.value as object,
        ),
      ).toEqual([UserRole.Admin]);
    });
  });
});
