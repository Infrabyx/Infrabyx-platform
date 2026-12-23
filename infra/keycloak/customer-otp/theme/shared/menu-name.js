// On a phone, Keycloak 26.8's account header has a menu button with an icon and no name (WCAG 4.1.2).
// The page is drawn by script, so the button is named whenever it appears. English is
// the fallback language.
const NAMES = { en: "Account menu", hi: "\u0916\u093e\u0924\u093e \u092e\u0947\u0928\u0942" };
const name = () => {
  const button = document.querySelector('[data-testid="options-kebab-toggle"]:not([aria-label])');
  button?.setAttribute("aria-label", NAMES[document.documentElement.lang] ?? NAMES.en);
};
new MutationObserver(name).observe(document.documentElement, { childList: true, subtree: true });
name();
