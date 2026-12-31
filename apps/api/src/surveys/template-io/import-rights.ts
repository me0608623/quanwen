import { BadRequestException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

// Explicit self-attestation, not proof of authorship. Run before file interceptors or network I/O.
export class ImportRightsGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    if (req.query.rights !== 'template-v1') {
      throw new BadRequestException('請先確認有權使用問卷，且已移除回覆與個資。');
    }
    return true;
  }
}

// Only a server-created sentinel can select the read-only path.
export const PREVIEW = Symbol('preview');
export type ImportTarget = string | typeof PREVIEW;
