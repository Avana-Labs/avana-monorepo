import {
  availableNetworkModes,
  DEFAULT_NETWORK_MODE,
  NETWORK_MODE_COOKIE,
  NETWORK_MODE_STORAGE_KEY,
  PENDING_SWITCH_KEY,
  SWITCH_ARRIVING_ATTRIBUTE,
} from "./modes"

/**
 * Inline <head> script (before first paint): keeps the session cookie equal to this tab's mode so
 * server renders match the tab. A tab whose server render used another tab's mode (a new tab
 * opened while another tab is in Sandbox, or a page restored from the back-forward cache after a
 * switch) reloads once into its own mode; a new tab starts on the default. A switch arriving on
 * its Dashboard marks <html> so the page stays covered until the switch overlay takes over.
 */
export function networkModeBootstrapScript(): string {
  const allowed = JSON.stringify(availableNetworkModes().map((mode) => mode.id))
  return `(function(){try{var K=${JSON.stringify(NETWORK_MODE_STORAGE_KEY)},C=${JSON.stringify(
    NETWORK_MODE_COOKIE,
  )},D=${JSON.stringify(DEFAULT_NETWORK_MODE)},A=${allowed},R=K+".reload";var root=document.documentElement;var rendered=root.getAttribute("data-network-mode");function sync(){var s=sessionStorage.getItem(K);if(A.indexOf(s)<0){s=D;sessionStorage.setItem(K,s)}document.cookie=C+"="+s+"; path=/; SameSite=Lax";return s}var s=sync();try{var P=JSON.parse(sessionStorage.getItem(${JSON.stringify(PENDING_SWITCH_KEY)})||"null");if(P&&P.target===s&&rendered===s&&location.pathname==="/dashboard"){root.setAttribute(${JSON.stringify(SWITCH_ARRIVING_ATTRIBUTE)},"");setTimeout(function(){root.removeAttribute(${JSON.stringify(SWITCH_ARRIVING_ATTRIBUTE)})},30000)}}catch(e){}if(rendered&&rendered!==s){if(sessionStorage.getItem(R)!==s){sessionStorage.setItem(R,s);location.replace(location.href);return}}else{sessionStorage.removeItem(R)}addEventListener("pageshow",function(e){if(e.persisted&&sync()!==rendered)location.reload()});addEventListener("focus",sync);document.addEventListener("visibilitychange",function(){if(!document.hidden)sync()})}catch(e){}})();`
}
