import { watch } from "vue";
import { getAuthState, libraryToken } from "./account";
import { favorites, FAVORITES_STORAGE_KEY } from "./favorites-store";
import { recentPlays } from "./recent-store";

export function syncFmLibraryAccount(): void {
  favorites.setAuth(getAuthState());
  recentPlays.syncAccount();
}

export function startFmLibrarySync(): () => void {
  const stop = watch(libraryToken, syncFmLibraryAccount, { immediate: true, flush: "sync" });
  const onStorage = (event: StorageEvent) => {
    if (event.key === FAVORITES_STORAGE_KEY) favorites.reloadLocal();
  };
  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    syncFmLibraryAccount();
    favorites.refreshAccount();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  return () => {
    stop();
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    favorites.setAuth({ status: "unknown", user: null, error: null });
  };
}
