// Keycloak 26.8's authenticator page points both labels at an element that does not exist, so a
// screen reader names neither field (WCAG 1.3.1, 4.1.2). Point each at the field of its own group.
const link = () => {
  for (const label of document.querySelectorAll("label[for]")) {
    if (document.getElementById(label.htmlFor)) continue;
    const field = label
      .closest(".pf-v5-c-form__group")
      ?.querySelector("input:not([type=hidden]), select, textarea");
    if (field?.id) label.htmlFor = field.id;
  }
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", link);
else link();
