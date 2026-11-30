/** Define safe session projections and server-derived authorization context. */
export interface Permission {
  resource: string;
  permission: string;
}
export interface Scope {
  id: string;
  segmentId: string;
  segmentName: string;
  applicationId: string | null;
  applicationName: string | null;
  role: string;
  permissions: Permission[];
}
export interface SessionDto {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    lastLogin: string | null;
    authenticationSource: string;
    manager: string | null;
    vendorIndicator: boolean;
    accessReviewDate: string | null;
  };
  permissions: Permission[];
  scopes: Scope[];
  csrfToken: string;
  expiresAt: string;
}
export interface Actor {
  userId: string;
  sessionId: string;
  csrfHash: string;
  platformAdmin: boolean;
  permissions: Permission[];
  scopes: Scope[];
}
declare global {
  namespace Express {
    interface Request {
      actor?: Actor;
      requestId: string;
      sessionToken?: string;
    }
  }
}
