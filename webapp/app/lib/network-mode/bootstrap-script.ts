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

/** Inline <head> script (before first paint): keeps the session cookie equal to this tab's mode so server renders match the tab. A `?network=` on arrival (the website's Use Avana menu) picks the tab's mode once and leaves the address. */
export function networkModeBootstrapScript(): string {
  const allowed = JSON.stringify(availableNetworkModes().map((mode) => mode.id))
  const deployed = JSON.stringify(deployedChainModes().map((mode) => mode.id))
  return `(function(){try{var K=${JSON.stringify(NETWORK_MODE_STORAGE_KEY)},C=${JSON.stringify(
    NETWORK_MODE_COOKIE,
  )},D=${JSON.stringify(DEFAULT_NETWORK_MODE)},L=${JSON.stringify(
    LAST_CHAIN_MODE_STORAGE_KEY,
  )},Y=${JSON.stringify(LAST_CHAIN_MODE_COOKIE)},A=${allowed},P=${deployed},R=K+".reload";var root=document.documentElement;function rendered(){return root.getAttribute("data-network-mode")}function first(){var l=null;try{l=localStorage.getItem(L)}catch(e){}if(!l||P.indexOf(l)<0)return D;if(window.cookieStore)cookieStore.set({name:Y,value:l,path:"/",sameSite:"lax",expires:Date.now()+${LAST_CHAIN_MODE_COOKIE_SECONDS}*1e3}).catch(function(){});else document.cookie=Y+"="+l+"; path=/; max-age=${LAST_CHAIN_MODE_COOKIE_SECONDS}; SameSite=Lax";return l}function sync(){var s=sessionStorage.getItem(K);if(A.indexOf(s)<0){s=first();sessionStorage.setItem(K,s)}if(s===rendered()&&window.cookieStore)cookieStore.set({name:C,value:s,path:"/",sameSite:"lax"}).catch(function(){});else document.cookie=C+"="+s+"; path=/; SameSite=Lax";return s}var q=new URLSearchParams(location.search),n=q.get("network");if(n!==null){if(n===D&&A.indexOf(n)>=0)sessionStorage.setItem(K,n);else if(A.indexOf(n)>=0&&P.indexOf(n)>=0){sessionStorage.setItem(K,n);try{localStorage.setItem(L,n)}catch(e){}}q.delete("network");var t=q.toString();history.replaceState(history.state,"",location.pathname+(t?"?"+t:"")+location.hash)}var s=sync(),r=rendered();if(r&&r!==s){if(sessionStorage.getItem(R)!==s){sessionStorage.setItem(R,s);location.replace(location.href);return}}else{sessionStorage.removeItem(R)}addEventListener("pageshow",function(e){if(e.persisted&&sync()!==rendered())location.reload()});addEventListener("focus",sync);document.addEventListener("visibilitychange",function(){if(!document.hidden)sync()})}catch(e){}})();`
}
