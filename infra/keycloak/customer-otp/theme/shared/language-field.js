// The language field of Keycloak 26.8's account page (PR-EQ-052 (1); WCAG 2.5.3).
// Its button carries the label "Select a locale" as its spoken name while it shows "Choose..." or
// the language, so a person who speaks what they see cannot reach it. The field's own label and the
// button's text together name it now, for every choice list of these pages. And a realm with one
// language has nothing to choose: the field is hidden (infrabyx.css). Which languages the realm has
// is read from the answer the page itself asks for; if it cannot be read, the field stays.
const LISTS = 'button.pf-v5-c-menu-toggle[id][aria-label]:not([aria-label=""])';
const name = () => {
  for (const button of document.querySelectorAll(LISTS)) {
    const label = document.querySelector(`label[for="${CSS.escape(button.id)}"]`);
    if (!label) continue;
    label.id ||= `${button.id}-label`;
    button.removeAttribute("aria-label");
    button.setAttribute("aria-labelledby", `${label.id} ${button.id}`);
  }
};
new MutationObserver(name).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["aria-label"],
  childList: true,
  subtree: true,
});
name();

const ask = window.fetch;
window.fetch = async (...args) => {
  const answer = await ask(...args);
  const url = args[0] instanceof Request ? args[0].url : String(args[0]);
  if (answer.ok && /\/account\/supportedLocales$/.test(url.split("?")[0]))
    try {
      const languages = await answer.clone().json();
      document.documentElement.toggleAttribute(
        "data-ipb-one-language",
        Array.isArray(languages) && languages.length === 1,
      );
    } catch {
      // Not a list: the page deals with its own answer, and the field stays.
    }
  return answer;
};
