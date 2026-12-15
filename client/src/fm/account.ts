// fmAuth and fmAccountId are computed refs. Only an opaque session number is mirrored.
import { computed, reactive, shallowRef } from "vue";

export interface FmLibraryAccess {
  base: () => string | null;
  token: () => string | null;
}

export type AuthState =
  | { status: "unknown" | "checking" | "anonymous"; user: null; error: null }
  | { status: "authenticated"; user: { id: string }; error: null }
  | { status: "unavailable"; user: null; error: string };

export class AuthChangedError extends Error {
  constructor() {
    super("账号状态已变化，请重试");
    this.name = "AuthChangedError";
  }
}

const access = shallowRef<FmLibraryAccess>({ base: () => null, token: () => null });
let previousToken: string | null = null;
let revision = 0;

export const fmAccount = reactive<{ auth: AuthState }>({
  auth: { status: "anonymous", user: null, error: null },
});
export const fmAuth = computed(() => fmAccount.auth);
export const fmAccountId = computed(() => fmAuth.value.user?.id ?? null);

export function setFmLibraryAccess(next: FmLibraryAccess): void {
  access.value = next;
  getAuthState();
}

export function libraryBase(): string | null {
  return access.value.base()?.replace(/\/+$/, "") || null;
}

export function libraryToken(): string | null {
  return access.value.token() || null;
}

export function getAuthState(): AuthState {
  const token = libraryToken();
  if (token !== previousToken) {
    previousToken = token;
    revision++;
    fmAccount.auth = token
      ? { status: "authenticated", user: { id: String(revision) }, error: null }
      : { status: "anonymous", user: null, error: null };
  }
  return fmAccount.auth;
}

export async function currentFmAccount(): Promise<string | null> {
  return getAuthState().user?.id ?? null;
}
