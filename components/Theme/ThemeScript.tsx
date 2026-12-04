import Script from "next/script"

// Runs before first paint so the right theme class is on <html> without a flash.
// next/script (beforeInteractive) is how Next injects an inline script into the
// initial HTML; a raw <script> element triggers React's "script tag" warning.
const SCRIPT = `(function(){try{var t=localStorage.getItem("theme")||"system";var d=t==="dark"||(t==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.remove("light","dark");r.classList.add(d?"dark":"light");r.style.colorScheme=d?"dark":"light"}catch(e){}})()`

export function ThemeScript() {
  return <Script id="theme-init" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: SCRIPT }} />
}
