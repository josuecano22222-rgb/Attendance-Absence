/** Typed access to the preload bridge. The renderer never talks to Node, SQLite, or the filesystem directly. */
declare global {
  interface Window {
    hrms: {
      login(username: string, password: string): Promise<{ mustChangePassword: boolean; actor: { username: string; roles: string[] } }>;
      logout(): Promise<null>;
      setupStatus(): Promise<{ required: boolean }>;
      setup(input: { fullName: string; username: string; email?: string | null; password: string; confirmPassword: string }): Promise<{ mustChangePassword: boolean; actor: { username: string; roles: string[] } }>;
      call<T = unknown>(channel: string, ...args: unknown[]): Promise<T>;
    };
  }
}

export interface Me {
  userId: string;
  username: string;
  fullName: string;
  roles: string[];
  employeeId: string | null;
}

export const api = {
  call: <T = any>(channel: string, ...args: unknown[]): Promise<T> => window.hrms.call<T>(channel, ...args),
};

/** Human-readable message for a failed call. Domain errors carry safe messages; internal errors are generic. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

export const ROLE_LABEL: Record<string, string> = {
  employee: 'Employee',
  leave_approver: 'Leave approver',
  hr_user: 'HR user',
  hr_manager: 'HR manager',
  system_admin: 'System admin',
};

export function hasAnyRole(me: Me | null, roles: string[]): boolean {
  return !!me && me.roles.some((r) => roles.includes(r));
}
