import { appRoleEnum } from '@edusphere/database/schema';

export type AppRole = (typeof appRoleEnum.enumValues)[number];

export interface AuthPrincipal {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  roles: AppRole[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPrincipal;
    }
  }
}

export {};
