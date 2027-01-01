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

/** The network this browser last used (any mode, Sandbox included); its presence also marks a browser that has visited before. */
export const LAST_VISIT_MODE_STORAGE_KEY = "avana.network-mode.last-visit"

/** Where a returning visitor's fresh open of the app's root lands. */
export const RETURNING_LANDING_PATH = "/portfolio"

/** A phone's screen: its root always opens on Swap. */
const PHONE_MEDIA = "(max-width: 767px)"

/**
 * Inline <head> script (before first paint): keeps the session cookie equal to this tab's mode so server renders match the tab. A `?network=` on arrival (the website's Use Avana menu) picks the tab's mode once and leaves the address.
 * A new tab opens on the network this browser used last (Sandbox, or a chain mode this build deploys), else on the chain mode a wallet last finished onboarding on, else on Sandbox: every address the same.
 * A fresh open of the bare root ("/" typed, bookmarked or in a new tab; not a reload, a back step or a page of this app) by a browser that has visited before opens the Portfolio instead, on the network it last used. A phone stays on Swap.
 */
export function networkModeBootstrapScript(): string {
  const allowed = JSON.stringify(availableNetworkModes().map((mode) => mode.id))
  const deployed = JSON.stringify(deployedChainModes().map((mode) => mode.id))
  return `(function(){try{var K=${JSON.stringify(NETWORK_MODE_STORAGE_KEY)},C=${JSON.stringify(
    NETWORK_MODE_COOKIE,
  )},D=${JSON.stringify(DEFAULT_NETWORK_MODE)},L=${JSON.stringify(
    LAST_CHAIN_MODE_STORAGE_KEY,
  )},Y=${JSON.stringify(LAST_CHAIN_MODE_COOKIE)},V=${JSON.stringify(LAST_VISIT_MODE_STORAGE_KEY)},A=${allowed},P=${deployed},R=K+".reload";var root=document.documentElement;function rendered(){return root.getAttribute("data-network-mode")}function first(){var l=null;try{l=localStorage.getItem(L)}catch(e){}if(!l||P.indexOf(l)<0)return D;if(window.cookieStore)cookieStore.set({name:Y,value:l,path:"/",sameSite:"lax",expires:Date.now()+${LAST_CHAIN_MODE_COOKIE_SECONDS}*1e3}).catch(function(){});else document.cookie=Y+"="+l+"; path=/; max-age=${LAST_CHAIN_MODE_COOKIE_SECONDS}; SameSite=Lax";return l}function pick(){var v=null;try{v=localStorage.getItem(V)}catch(e){}return v&&A.indexOf(v)>=0&&(v===D||P.indexOf(v)>=0)?v:first()}function remember(){try{var m=sessionStorage.getItem(K);if(A.indexOf(m)>=0)localStorage.setItem(V,m)}catch(e){}}function sync(){var s=sessionStorage.getItem(K);if(A.indexOf(s)<0){s=pick();sessionStorage.setItem(K,s)}if(s===rendered()&&window.cookieStore)cookieStore.set({name:C,value:s,path:"/",sameSite:"lax"}).catch(function(){});else document.cookie=C+"="+s+"; path=/; SameSite=Lax";remember();return s}function land(){if(location.pathname!=="/"||location.search||location.hash)return false;if(window.matchMedia&&matchMedia(${JSON.stringify(PHONE_MEDIA)}).matches)return false;var e=performance.getEntriesByType&&performance.getEntriesByType("navigation")[0];if(!e||e.type!=="navigate")return false;if(document.referrer){try{if(new URL(document.referrer).origin===location.origin)return false}catch(x){}}var v=null,c=null;try{v=localStorage.getItem(V);c=localStorage.getItem(L)}catch(x){}if(!v&&!c)return false;var s=sessionStorage.getItem(K);if(A.indexOf(s)<0){s=pick();sessionStorage.setItem(K,s)}document.cookie=C+"="+s+"; path=/; SameSite=Lax";location.replace(${JSON.stringify(RETURNING_LANDING_PATH)});return true}if(land())return;addEventListener("pagehide",remember);var q=new URLSearchParams(location.search),n=q.get("network");if(n!==null){if(n===D&&A.indexOf(n)>=0)sessionStorage.setItem(K,n);else if(A.indexOf(n)>=0&&P.indexOf(n)>=0){sessionStorage.setItem(K,n);try{localStorage.setItem(L,n)}catch(e){}}q.delete("network");var t=q.toString();history.replaceState(history.state,"",location.pathname+(t?"?"+t:"")+location.hash)}var s=sync(),r=rendered();if(r&&r!==s){if(sessionStorage.getItem(R)!==s){sessionStorage.setItem(R,s);location.replace(location.href);return}}else{sessionStorage.removeItem(R)}addEventListener("pageshow",function(e){if(e.persisted&&sync()!==rendered())location.reload()});addEventListener("focus",sync);document.addEventListener("visibilitychange",function(){if(!document.hidden)sync()})}catch(e){}})();`
}
