import {
  availableNetworkModes,
  DEFAULT_NETWORK_MODE,
  deployedChainModes,
  LAST_CHAIN_MODE_COOKIE,
  LAST_CHAIN_MODE_COOKIE_SECONDS,
  LAST_CHAIN_MODE_STORAGE_KEY,
  NETWORK_MODE_COOKIE,
  NETWORK_MODE_STORAGE_KEY,
} from "./modes"

/**
 * Inline <head> script (before first paint): keeps the session cookie equal to this tab's mode so
 * server renders match the tab. A tab whose server render used another tab's mode (a new tab
 * opened while another tab is in Sandbox, or a page restored from the back-forward cache after a
 * switch) reloads once into its own mode. A new tab starts on the chain mode an onboarded wallet
 * last used in this browser (localStorage) when this build deploys it, else on the default, Sandbox:
 * a remembered mode without a deployment here would open on empty states (R7). The server reads the same rule from a
 * year-long copy of that mode, which a new tab renews here, so its first page needs no reload. The page's mode is
 * read from `<html data-network-mode>` when needed, since an in-place switch changes it.
 *
 * The cookie is written through `cookieStore`, which does not stop the page while the browser stores it, as
 * `document.cookie` does on every load and return to the tab (S7-108: a DevTools issue on every page). Right before a
 * reload it is `document.cookie`, since the request that follows must carry it.
 */
export function networkModeBootstrapScript(): string {
  const allowed = JSON.stringify(availableNetworkModes().map((mode) => mode.id))
  const deployed = JSON.stringify(deployedChainModes().map((mode) => mode.id))
  return `(function(){try{var K=${JSON.stringify(NETWORK_MODE_STORAGE_KEY)},C=${JSON.stringify(
    NETWORK_MODE_COOKIE,
  )},D=${JSON.stringify(DEFAULT_NETWORK_MODE)},L=${JSON.stringify(
    LAST_CHAIN_MODE_STORAGE_KEY,
  )},Y=${JSON.stringify(LAST_CHAIN_MODE_COOKIE)},A=${allowed},P=${deployed},R=K+".reload";var root=document.documentElement;function rendered(){return root.getAttribute("data-network-mode")}function first(){var l=null;try{l=localStorage.getItem(L)}catch(e){}if(!l||P.indexOf(l)<0)return D;if(window.cookieStore)cookieStore.set({name:Y,value:l,path:"/",sameSite:"lax",expires:Date.now()+${LAST_CHAIN_MODE_COOKIE_SECONDS}*1e3}).catch(function(){});else document.cookie=Y+"="+l+"; path=/; max-age=${LAST_CHAIN_MODE_COOKIE_SECONDS}; SameSite=Lax";return l}function sync(){var s=sessionStorage.getItem(K);if(A.indexOf(s)<0){s=first();sessionStorage.setItem(K,s)}if(s===rendered()&&window.cookieStore)cookieStore.set({name:C,value:s,path:"/",sameSite:"lax"}).catch(function(){});else document.cookie=C+"="+s+"; path=/; SameSite=Lax";return s}var s=sync(),r=rendered();if(r&&r!==s){if(sessionStorage.getItem(R)!==s){sessionStorage.setItem(R,s);location.replace(location.href);return}}else{sessionStorage.removeItem(R)}addEventListener("pageshow",function(e){if(e.persisted&&sync()!==rendered())location.reload()});addEventListener("focus",sync);document.addEventListener("visibilitychange",function(){if(!document.hidden)sync()})}catch(e){}})();`
}
