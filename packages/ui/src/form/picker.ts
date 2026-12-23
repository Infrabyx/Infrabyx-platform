// What `ValidatedForm` and a widget that is not one native control say to each other (PR-EQ-020,
// PR-OH-20). The widget marks its root with `data-ibx-widget="<field id>"` and keeps the message of
// its present error, if any, in `data-ibx-problem`. The form asks it to show the error with a
// `ibx:check` event; the widget says its error has gone with a bubbling `ibx:fixed`.
export const WIDGET_ATTR = "data-ibx-widget";
export const PROBLEM_ATTR = "data-ibx-problem";
export const CHECK_EVENT = "ibx:check";
export const FIXED_EVENT = "ibx:fixed";
