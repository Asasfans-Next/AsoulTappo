import { computed, getCurrentInstance, onActivated, onDeactivated, ref } from "vue";
import { isPanelWindow } from "./tauri";
import { ui } from "../stores/ui";
import { windowVisible } from "../stores/activity";

/** Whether the component being set up lies in a KeepAlive page that is shown: one mounted under a page put away (its
 *  page still updates) is not, until the page comes back. */
export function inShownPage(): boolean {
  for (let at = getCurrentInstance(); at; at = at.parent) if (at.isDeactivated) return false;
  return true;
}

/** Whether a component may be seen: its window is on screen, its KeepAlive page is the shown one, and the
 * native panel is open. */
export function usePageActive() {
  const mounted = ref(inShownPage());
  onActivated(() => { mounted.value = true; });
  onDeactivated(() => { mounted.value = false; });
  return computed(() => mounted.value && windowVisible.value && (!isPanelWindow || (ui.panelOpen && !ui.panelMinimized)));
}
