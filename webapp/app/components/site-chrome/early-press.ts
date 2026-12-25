/** The header is drawn by the server and shows well before the page's code has loaded, when no button answers yet. This inline <head> script keeps the last one, dims its button (without touching the markup React is about to check), and the header acts on it once it is live. A press elsewhere on the page drops it. */
export const earlyPressScript = `(()=>{let held=null,fade=null;const drop=()=>{if(fade)fade.cancel();held=fade=null};const onClick=(e)=>{const c=e.target.closest&&e.target.closest("[data-site-header] button,[data-site-header] [data-wallet-control]");if(!c){drop();return}e.preventDefault();e.stopImmediatePropagation();if(c===held)return;drop();held=c;const box=c.tagName==="BUTTON"?c:c.firstElementChild;if(box&&box.animate)fade=box.animate([{opacity:.4},{opacity:matchMedia("(prefers-reduced-motion: reduce)").matches?.4:1}],{duration:700,direction:"alternate",iterations:Infinity,easing:"ease-in-out"})};addEventListener("click",onClick,true);window.__avanaEarlyPress=()=>{removeEventListener("click",onClick,true);const c=held;drop();delete window.__avanaEarlyPress;return c}})()`

declare global {
  interface Window {
    __avanaEarlyPress?: () => Element | null
  }
}

/** Ends the script's watch and returns the button it kept, if that button is still on the page. */
export function takeEarlyPress(): HTMLButtonElement | null {
  const held = window.__avanaEarlyPress?.()
  if (!held?.isConnected) return null
  return held instanceof HTMLButtonElement ? held : held.querySelector("button")
}
